// Janelas que aparecem ao entrar (#883): Novidades da versão antes dos comunicados, nunca as duas
// juntas, e só saem pelos botões. Com 2 ou mais comunicados na fila há o "Marcar todos como lidos" (#1052).
// As actions de comunicado são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, DEPOIS_DA_ANIMACAO_MS, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { NOVIDADES_DA_VERSAO } from '@/lib/novidades/lista'
import { novidadeParaMostrar } from '@/lib/novidades/regra'
import type { NovidadeDaVersao } from '@/lib/novidades/tipos'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const marcarComoLido = mock.fn(async (_id: string) => undefined)
const marcarTodos = mock.fn(async (_ids: string[]) => undefined)
mock.module('../admin/comunicados/actions', {
  namedExports: {
    marcarComoLidoAction: (id: string) => marcarComoLido(id),
    marcarTodosComoLidosAction: (ids: string[]) => marcarTodos(ids),
  },
})

const COMUNICADOS = [
  { id: 'c1', titulo: 'Reunião de sexta', conteudo: 'Às 9h na loja.' },
  { id: 'c2', titulo: 'Inventário', conteudo: 'Conferir o estoque.' },
]
const TRES = [...COMUNICADOS, { id: 'c3', titulo: 'Uniforme', conteudo: 'Usar a camisa nova.' }]
const MARCAR_TODOS = 'Marcar todos como lidos'

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  marcarComoLido.mock.resetCalls()
  marcarTodos.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
  for (const nome of Object.keys(cookiesDoNavegador())) document.cookie = `${nome}=; path=/; max-age=0`
})

/** Os cookies que o navegador mandaria ao servidor no próximo pedido. */
const cookiesDoNavegador = (): Record<string, string> =>
  Object.fromEntries(document.cookie.split('; ').filter(Boolean).map(c => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)]))

const NOVIDADE: NovidadeDaVersao = {
  versao: '1.36.0',
  data: '2026-11-13',
  novidades: [{ titulo: 'Janela de novidades', texto: 'Mostra o que mudou.' }],
  correcoes: [{ titulo: 'Busca de clientes', texto: 'Voltou a achar pelo CPF.' }],
}

const janelasAbertas = () => document.querySelectorAll('[data-slot="dialog-content"]').length
const botoes = () => [...document.querySelectorAll<HTMLButtonElement>('[data-slot="dialog-content"] button')]
const rotulos = () => botoes().map(b => b.textContent)
const desabilitados = () => botoes().map(b => b.disabled)
const alerta = () => document.querySelector('[role="alert"]')?.textContent ?? null
const filasEnviadas = () => marcarTodos.mock.calls.map(c => c.arguments[0])

/** O que o navegador dispara num clique no fundo escuro, fora da janela. */
async function clicarFora(act: (f: () => Promise<void>) => Promise<void>) {
  const fundo = document.querySelector('[data-slot="dialog-overlay"]')
  assert.ok(fundo, 'fundo da janela não encontrado')
  await act(async () => {
    for (const tipo of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      fundo.dispatchEvent(new window.MouseEvent(tipo, { bubbles: true, cancelable: true, button: 0 }))
    }
    await esperar(DEPOIS_DA_ANIMACAO_MS)
  })
}

async function montarComunicados(comunicados = COMUNICADOS) {
  const { ComunicadoModal } = await import('./comunicado-modal')
  const t = await montarDialogo(ComunicadoModal, { comunicados })
  montados.push(t.desmontar)
  return t
}

test('comunicado: Esc não fecha', async () => {
  const t = await montarComunicados()
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Reunião de sexta/)
})

test('comunicado: clique fora não fecha', async () => {
  const t = await montarComunicados()
  await clicarFora(t.act)
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Reunião de sexta/)
})

test('comunicado: LIDO marca como lido e passa ao próximo', async () => {
  const t = await montarComunicados()
  assert.match(textoDaTela(), /1 de 2/)
  await t.clique('LIDO')
  assert.deepEqual(marcarComoLido.mock.calls.map(c => c.arguments[0]), ['c1'])
  assert.match(textoDaTela(), /Inventário/)
  assert.match(textoDaTela(), /2 de 2/)
})

// O layout recarregado pelo revalidatePath vem com a lista encolhida. Redesenhar aqui repete esse
// efeito depois do clique; a ordem exata entre a volta da action e o novo render não é reproduzida.
test('comunicado: LIDO no 1º, com a lista recarregada só com o 2º, segue para o 2º sem erro', async () => {
  const t = await montarComunicados()
  await t.clique('LIDO')
  await t.redesenhar({ comunicados: [COMUNICADOS[1]] })
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Inventário/)
  assert.match(textoDaTela(), /2 de 2/)
})

test('comunicado: LIDO no 2º, com a lista recarregada vazia, fecha a janela sem erro', async () => {
  const t = await montarComunicados()
  await t.clique('LIDO')
  await t.redesenhar({ comunicados: [COMUNICADOS[1]] })
  await t.clique('LIDO')
  await t.redesenhar({ comunicados: [] })
  assert.equal(janelasAbertas(), 0)
  assert.deepEqual(marcarComoLido.mock.calls.map(c => c.arguments[0]), ['c1', 'c2'])
})

test('comunicado: com 2 ou mais na fila, o botão de marcar todos vem antes do LIDO', async () => {
  await montarComunicados(TRES)
  assert.deepEqual(rotulos(), [MARCAR_TODOS, 'LIDO'])
  assert.match(textoDaTela(), /1 de 3/)
})

test('comunicado: com 2 na fila já há o botão de marcar todos', async () => {
  await montarComunicados()
  assert.deepEqual(rotulos(), [MARCAR_TODOS, 'LIDO'])
})

test('comunicado: com um só na fila, só o LIDO, sem contador', async () => {
  await montarComunicados([COMUNICADOS[0]])
  assert.deepEqual(rotulos(), ['LIDO'])
  assert.doesNotMatch(textoDaTela(), /1 de 1/)
})

test('comunicado: marcar todos envia a fila inteira numa chamada, sem passar pelo LIDO, e fecha', async () => {
  const t = await montarComunicados(TRES)
  await t.clique(MARCAR_TODOS)
  assert.deepEqual(filasEnviadas(), [['c1', 'c2', 'c3']])
  assert.equal(marcarComoLido.mock.callCount(), 0)
  assert.equal(janelasAbertas(), 0)
})

test('comunicado: depois de um LIDO, marcar todos envia a fila da janela e fecha', async () => {
  const t = await montarComunicados(TRES)
  await t.clique('LIDO')
  await t.redesenhar({ comunicados: TRES.slice(1) })
  await t.clique(MARCAR_TODOS)
  assert.deepEqual(filasEnviadas(), [['c1', 'c2', 'c3']])
  assert.equal(janelasAbertas(), 0)
})

test('comunicado: o publicado com a janela aberta fica fora do marcar todos', async () => {
  const t = await montarComunicados(TRES)
  await t.redesenhar({ comunicados: [...TRES, { id: 'c4', titulo: 'Chegou depois', conteudo: 'Novo.' }] })
  await t.clique(MARCAR_TODOS)
  assert.deepEqual(filasEnviadas(), [['c1', 'c2', 'c3']])
})

test('comunicado: gravando todos, os dois botões ficam desabilitados, o LIDO mantém o texto e Esc não fecha', async () => {
  const gravacao = Promise.withResolvers<undefined>()
  marcarTodos.mock.mockImplementationOnce(() => gravacao.promise)
  const t = await montarComunicados(TRES)
  await t.clique(MARCAR_TODOS)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.deepEqual(rotulos(), ['Marcando todos...', 'LIDO'])
  assert.deepEqual(desabilitados(), [true, true])
  assert.equal(janelasAbertas(), 1)
  await t.act(async () => { gravacao.resolve(undefined); await esperar(0) })
  assert.equal(janelasAbertas(), 0)
})

test('comunicado: gravando o LIDO, os dois botões ficam desabilitados e o de marcar todos mantém o texto', async () => {
  const gravacao = Promise.withResolvers<undefined>()
  marcarComoLido.mock.mockImplementationOnce(() => gravacao.promise)
  const t = await montarComunicados(TRES)
  await t.clique('LIDO')
  assert.deepEqual(rotulos(), [MARCAR_TODOS, 'Registrando...'])
  assert.deepEqual(desabilitados(), [true, true])
  await t.act(async () => { gravacao.resolve(undefined); await esperar(0) })
  assert.deepEqual(desabilitados(), [false, false])
})

test('comunicado: falha ao marcar todos mantém a janela com a frase fixa e deixa tentar de novo', async () => {
  marcarTodos.mock.mockImplementationOnce(async () => { throw new Error('detalhe do servidor') })
  const t = await montarComunicados(TRES)
  await t.clique(MARCAR_TODOS)
  assert.equal(janelasAbertas(), 1)
  assert.equal(alerta(), 'Não foi possível marcar todos. Tente de novo.')
  assert.doesNotMatch(textoDaTela(), /detalhe do servidor/)
  assert.deepEqual(rotulos(), [MARCAR_TODOS, 'LIDO'])
  assert.deepEqual(desabilitados(), [false, false])

  const gravacao = Promise.withResolvers<undefined>()
  marcarTodos.mock.mockImplementationOnce(() => gravacao.promise)
  await t.clique(MARCAR_TODOS)
  assert.equal(alerta(), null)
  await t.act(async () => { gravacao.resolve(undefined); await esperar(0) })
  assert.equal(janelasAbertas(), 0)
})

test('comunicado: falha no LIDO mantém o mesmo comunicado, mostra o erro e deixa tentar de novo', async () => {
  marcarComoLido.mock.mockImplementationOnce(async () => { throw new Error('detalhe do servidor') })
  const t = await montarComunicados(TRES)
  await t.clique('LIDO')
  assert.equal(alerta(), 'Não foi possível marcar como lido. Tente de novo.')
  assert.match(textoDaTela(), /1 de 3/)
  assert.deepEqual(desabilitados(), [false, false])
  await t.clique('LIDO')
  assert.equal(alerta(), null)
  assert.match(textoDaTela(), /2 de 3/)
})
test('comunicado: o LIDO depois da falha tira a frase e passa ao próximo', async () => {
  marcarTodos.mock.mockImplementationOnce(async () => { throw new Error('falhou') })
  const t = await montarComunicados(TRES)
  await t.clique(MARCAR_TODOS)
  await t.clique('LIDO')
  assert.equal(alerta(), null)
  assert.match(textoDaTela(), /2 de 3/)
})

// O botão de marcar todos é o 1º da janela: com o foco padrão, um Enter ao abrir o acionaria.
test('comunicado: com os dois botões, a janela abre com o foco no LIDO', async () => {
  const t = await montarComunicados(TRES)
  await t.act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(document.activeElement?.textContent, 'LIDO')
})

async function montarAvisos(novidade: NovidadeDaVersao | null, usuarioId = 'pessoa-a') {
  const { AvisosDoAcesso } = await import('./avisos-do-acesso')
  const t = await montarDialogo(AvisosDoAcesso, { novidade, usuarioId, comunicados: COMUNICADOS })
  montados.push(t.desmontar)
  return t
}

test('novidade vem antes dos comunicados, sozinha, com versão, data, seções e itens', async () => {
  await montarAvisos(NOVIDADE)
  assert.equal(janelasAbertas(), 1)
  const texto = textoDaTela()
  assert.match(texto, /Novidades do MOVA, versão 1\.36\.0/)
  assert.match(texto, /13\/11\/2026/)
  const secoes = [...document.querySelectorAll('[data-slot="dialog-content"] h3')].map(h => h.textContent)
  assert.deepEqual(secoes, ['Novidades', 'Correções'])
  assert.match(texto, /Janela de novidades/)
  assert.match(texto, /Voltou a achar pelo CPF\./)
  assert.doesNotMatch(texto, /Reunião de sexta/)
})

test('novidade: um botão só, o Entendi', async () => {
  await montarAvisos(NOVIDADE)
  assert.deepEqual(rotulos(), ['Entendi'])
})

test('seção sem item não aparece', async () => {
  await montarAvisos({ ...NOVIDADE, novidades: undefined })
  const secoes = [...document.querySelectorAll('[data-slot="dialog-content"] h3')].map(h => h.textContent)
  assert.deepEqual(secoes, ['Correções'])
})

test('Entendi grava o cookie da pessoa com a versão e passa aos comunicados, sem marcar nenhum como lido', async () => {
  const t = await montarAvisos(NOVIDADE, 'pessoa-a')
  await t.clique('Entendi')
  assert.deepEqual(cookiesDoNavegador(), { 'novidade-vista-pessoa-a': '1.36.0' })
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Reunião de sexta/)
  assert.doesNotMatch(textoDaTela(), /Novidades do MOVA/)
  assert.equal(marcarComoLido.mock.callCount(), 0)
})

test('no próximo acesso, a regra com o cookie gravado não mostra mais para a pessoa, e a outra continua vendo', async () => {
  // A janela mostra a versão mais nova da lista, não a primeira: a ordem da lista não importa.
  const atual = novidadeParaMostrar(NOVIDADES_DA_VERSAO, 'aux_adm', null)
  assert.ok(atual)
  const t = await montarAvisos(atual, 'pessoa-a')
  await t.clique('Entendi')
  const cookies = cookiesDoNavegador()
  const versaoVista = (usuarioId: string) => cookies[`novidade-vista-${usuarioId}`] ?? null
  assert.equal(novidadeParaMostrar(NOVIDADES_DA_VERSAO, 'aux_adm', versaoVista('pessoa-a')), null)
  assert.equal(novidadeParaMostrar(NOVIDADES_DA_VERSAO, 'aux_adm', versaoVista('pessoa-b'))?.versao, atual.versao)
})

test('novidade: Esc e clique fora não fecham', async () => {
  const t = await montarAvisos(NOVIDADE)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  await clicarFora(t.act)
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Novidades do MOVA, versão 1\.36\.0/)
  assert.deepEqual(cookiesDoNavegador(), {})
})

test('sem novidade, os comunicados aparecem direto', async () => {
  await montarAvisos(null)
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Reunião de sexta/)
  assert.doesNotMatch(textoDaTela(), /Novidades do MOVA/)
})

test('o layout recarregado depois do Entendi (novidade nula) não fecha o comunicado aberto', async () => {
  // O LIDO do comunicado faz revalidatePath do layout: a novidade volta nula, porque o cookie já está gravado.
  const t = await montarAvisos(NOVIDADE)
  await t.clique('Entendi')
  await t.clique('LIDO')
  assert.match(textoDaTela(), /Inventário/)
  await t.redesenhar({ novidade: null, usuarioId: 'pessoa-a', comunicados: COMUNICADOS })
  assert.equal(janelasAbertas(), 1)
  assert.match(textoDaTela(), /Inventário/)
  assert.match(textoDaTela(), /2 de 2/)
})
