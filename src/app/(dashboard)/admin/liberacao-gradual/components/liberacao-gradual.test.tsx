// Tela Liberação gradual (#364, B1): lista das funções com filtros, folha com "Ligar para todos" e "Desligar", as duas
// confirmações, trava enquanto envia, erro de gravação com o motivo. A action é a fronteira de fora (mock); o resto roda.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, escolher } from '@/test/eventos-dom'
import { apertarEscape, DEPOIS_DA_ANIMACAO_MS, esperar } from '@/test/dialogo-em-tela'
import type { FuncaoDaTela, GrupoDaTela, SobraDaTela } from '@/lib/liberacao-gradual-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados?: unknown } | { ok: false; erro: string }
const PADRAO = async (): Promise<Resposta> => ({ ok: true })
let respostaEstado: () => Promise<Resposta> = PADRAO
let respostaGrupo: (entrada: unknown) => Promise<Resposta> = PADRAO
const mudarEstado = mock.fn(async (_entrada: unknown): Promise<Resposta> => respostaEstado())
const alternarGrupo = mock.fn(async (entrada: unknown): Promise<Resposta> => respostaGrupo(entrada))
mock.module('../actions', { namedExports: { mudarEstadoAction: (e: unknown) => mudarEstado(e), alternarGrupoAction: (e: unknown) => alternarGrupo(e), excluirSobraAction: async () => ({ ok: true }) } })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  mudarEstado.mock.resetCalls()
  alternarGrupo.mock.resetCalls()
  respostaEstado = PADRAO
  respostaGrupo = PADRAO
  for (const desmontar of montados.splice(0)) await desmontar()
})

// Chaves distintas só aqui: a lista do código tem uma só, e a tela acha a função aberta pela chave.
const chave = (c: string) => c as FuncaoDaTela['chave']
const FUNCOES: FuncaoDaTela[] = [
  { chave: chave('agenda'), nome: 'Agenda de entregas', estado: 'escolhidos', idsMarcados: ['g1', 'g2', 'g3', 'g4'], diasEmTodos: null },
  { chave: chave('pedido'), nome: 'Pedido com vários itens', estado: 'todos', idsMarcados: [], diasEmTodos: 12 },
  { chave: chave('teste'), nome: 'Função de teste', estado: 'desligada', idsMarcados: [], diasEmTodos: null },
]

// 30 grupos em 6 Contas: g1 a g30, "Grupo 1" a "Grupo 30".
const GRUPOS: GrupoDaTela[] = Array.from({ length: 30 }, (_, i) => ({ id: `g${i + 1}`, nome: `Grupo ${i + 1}`, contaId: `c${Math.floor(i / 5) + 1}`, contaNome: `Conta ${Math.floor(i / 5) + 1}` }))

async function montar(funcoes = FUNCOES, grupos = GRUPOS, sobras: SobraDaTela[] = []) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { LiberacaoGradual } = await import('./liberacao-gradual')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(LiberacaoGradual, { funcoes, grupos, sobras })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  const depois = () => act(() => esperar(DEPOIS_DA_ANIMACAO_MS))
  // O que o revalidatePath faz depois de gravar: a página manda as funções com o estado novo.
  const novasProps = (novas: FuncaoDaTela[]) => act(async () => { root.render(createElement(LiberacaoGradual, { funcoes: novas, grupos, sobras })) })
  return { clique: async (el: Element | null | undefined) => { await clicar(el); await act(() => esperar(30)) }, depois, novasProps }
}

const texto = () => document.body.textContent ?? ''
const botao = (rotulo: string) => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === rotulo)
const linha = (nome: string) => [...document.querySelectorAll('li button')].find(b => (b.textContent ?? '').startsWith(nome))
const selectDeEstado = () => document.querySelector<HTMLSelectElement>('select[aria-label="Estado"]')!
const campoDeBusca = () => document.querySelector<HTMLInputElement>('input[aria-label="Buscar função"]')!
const contador = () => document.querySelector('[role="status"]')?.textContent
const dialogos = () => [...document.querySelectorAll('[data-slot="dialog-content"]')]
// O botão que confirma é o último do rodapé da última janela aberta (a confirmação fica por cima da folha).
const botaoQueConfirma = () => [...document.querySelectorAll('[data-slot="dialog-footer"]')].at(-1)?.querySelectorAll('button').item(1)
const faixaDeErro = () => document.querySelector('[role="alert"] p')?.textContent

test('a lista mostra cada função com a situação em palavras simples, e o contador "X de Y funções"', async () => {
  await montar()
  assert.equal(linha('Agenda de entregas')?.textContent, 'Agenda de entregas4 de 30 grupos veem')
  assert.equal(linha('Pedido com vários itens')?.textContent, 'Pedido com vários itensTodos veem, há 12 dias')
  assert.equal(linha('Função de teste')?.textContent, 'Função de testeNinguém vê ainda')
  assert.equal(contador(), '3 de 3 funções')
  assert.doesNotMatch(texto(), /chave|órfã|escolhidos/i)
})

test('filtro por estado e busca sem acento diminuem a lista e o contador; sem resultado, diz que nada foi achado', async () => {
  await montar()
  await escolher(selectDeEstado(), 'todos')
  assert.equal(contador(), '1 de 3 funções')
  assert.equal(linha('Agenda de entregas'), undefined)
  await escolher(selectDeEstado(), '')
  await digitar(campoDeBusca(), 'FUNCAO')
  assert.equal(contador(), '1 de 3 funções')
  assert.ok(linha('Função de teste'))
  await digitar(campoDeBusca(), 'inexistente')
  assert.equal(contador(), '0 de 3 funções')
  assert.ok(texto().includes('Nada encontrado com esses filtros'))
})

test('o select de estado mostra o texto das opções, não o valor interno', async () => {
  await montar()
  const opcoes = [...selectDeEstado().options].map(o => o.textContent)
  assert.deepEqual(opcoes, ['Todos os estados', 'Ninguém vê ainda', 'Alguns grupos veem', 'Todos veem'])
})

test('tocar numa função abre a folha com o nome, a situação e só os botões que fazem sentido', async () => {
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  assert.equal(dialogos().length, 1)
  assert.ok(texto().includes('4 de 30 grupos veem'))
  assert.ok(botao('Ligar para todos') && botao('Desligar') && botao('Fechar'))
  await clique(botao('Fechar'))
  await depois()
  await clique(linha('Pedido com vários itens'))
  assert.ok(botao('Desligar') && !botao('Ligar para todos'))
  await clique(botao('Fechar'))
  await depois()
  await clique(linha('Função de teste'))
  assert.ok(botao('Ligar para todos') && !botao('Desligar'))
})

test('Ligar para todos pede confirmação com o efeito e não grava antes; cancelar não grava', async () => {
  const { clique } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  assert.ok(texto().includes('Ligar Agenda de entregas para todos?'))
  assert.ok(texto().includes('Os 30 grupos passam a ver a função em até 30 segundos. Grupo novo também vai ver.'))
  assert.equal(mudarEstado.mock.callCount(), 0)
  await clique(botao('Cancelar'))
  assert.equal(mudarEstado.mock.callCount(), 0)
  assert.equal(dialogos().length, 1, 'só a confirmação fechou; a folha segue aberta')
})

test('confirmar Ligar para todos envia só a função e o estado "todos"; dá certo: a confirmação fecha e diz Salvo', async () => {
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  await depois()
  assert.deepEqual(mudarEstado.mock.calls.map(c => c.arguments), [[{ chave: 'agenda', estado: 'todos' }]])
  assert.equal(dialogos().length, 1)
  assert.ok(texto().includes('Salvo. Ligada para todos.'))
})

test('Desligar pede confirmação, diz que os grupos ligados são desmarcados, e envia o estado "desligada"', async () => {
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Desligar'))
  assert.ok(texto().includes('Desligar Agenda de entregas?'))
  assert.ok(texto().includes('Ninguém mais vê a função, em até 30 segundos. Os grupos ligados hoje são desmarcados.'))
  assert.equal(mudarEstado.mock.callCount(), 0)
  await clique(botaoQueConfirma())
  await depois()
  assert.deepEqual(mudarEstado.mock.calls.map(c => c.arguments), [[{ chave: 'agenda', estado: 'desligada' }]])
  assert.ok(texto().includes('Salvo. Desligada.'))
})

test('enquanto envia: botões travados, "Ligando" no lugar do rótulo, Escape não fecha e um segundo clique não envia de novo', async () => {
  let liberar: () => void = () => {}
  respostaEstado = () => new Promise<Resposta>(r => { liberar = () => r({ ok: true }) })
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  assert.equal(botao('Ligando')?.disabled, true)
  assert.equal(botao('Cancelar')?.disabled, true)
  assert.equal(botao('Fechar')?.disabled, true)
  await clique(botao('Ligando'))
  await clique(botao('Desligar'))
  assert.equal(mudarEstado.mock.callCount(), 1)
  const { act } = await import('react')
  await act(async () => { apertarEscape() })
  await depois()
  assert.equal(dialogos().length, 2, 'Escape não fechou nada durante o envio')
  assert.ok(texto().includes('Ligar Agenda de entregas para todos?'))
  await act(async () => { liberar(); await esperar(30) })
  await depois()
  assert.equal(dialogos().length, 1)
})

test('Escape sem envio fecha só a confirmação', async () => {
  const { clique, depois } = await montar()
  const { act } = await import('react')
  await clique(linha('Agenda de entregas'))
  await clique(botao('Desligar'))
  await act(async () => { apertarEscape() })
  await depois()
  assert.equal(texto().includes('Desligar Agenda de entregas?'), false)
  assert.equal(dialogos().length, 1)
  assert.equal(mudarEstado.mock.callCount(), 0)
})

test('recusa da action: a frase do servidor aparece com "Tentar de novo", e Tentar de novo reabre a confirmação', async () => {
  respostaEstado = async () => ({ ok: false, erro: 'Sem permissão' })
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Desligar'))
  await clique(botaoQueConfirma())
  await depois()
  assert.equal(faixaDeErro(), 'Não deu para salvar: Sem permissão. Nada mudou. Tente de novo.')
  assert.equal(texto().includes('Salvo.'), false)
  assert.equal(texto().includes('Desligar Agenda de entregas?'), false, 'a confirmação fechou')
  await clique(botao('Tentar de novo'))
  assert.ok(texto().includes('Desligar Agenda de entregas?'))
  assert.equal(faixaDeErro(), undefined, 'o erro sai ao tentar de novo')
  assert.equal(mudarEstado.mock.callCount(), 1, 'tentar de novo só reabre; quem envia é o botão da confirmação')
})

test('falha inesperada (a action lança) vira a frase de nada mudou, sem quebrar a tela', async () => {
  respostaEstado = async () => { throw new Error('banco fora') }
  const { clique, depois } = await montar()
  await clique(linha('Função de teste'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  await depois()
  assert.equal(faixaDeErro(), 'Não deu para salvar. Nada mudou. Tente de novo.')
  assert.ok(botao('Ligar para todos'), 'a folha segue aberta e utilizável')
})

test('a folha e as confirmações não têm o X: só os botões do protótipo', async () => {
  const { clique } = await montar()
  await clique(linha('Agenda de entregas'))
  assert.equal(document.querySelector('[data-slot="dialog-close"]'), null)
  await clique(botao('Desligar'))
  assert.equal(document.querySelector('[data-slot="dialog-close"]'), null)
})

// No celular os dois campos têm 44 px de altura, como no protótipo (390 px); a área de toque por pseudo-elemento não
// vale para select e input. Do md em diante voltam à altura de 36 px.
test('o select de estado e a busca têm 44 px de altura no celular', async () => {
  await montar()
  for (const campo of [selectDeEstado(), campoDeBusca()]) {
    assert.ok(campo.className.includes('max-md:h-11'), campo.getAttribute('aria-label') ?? '')
  }
})

// Teste de proteção (sem vermelho antes): a tela já não depende de um ramo que a própria action muda, mas é o defeito
// que o AGENTS.md cita para Server Action com revalidatePath, e só o navegador o mostrava.
test('depois de gravar, a página manda as funções novas: a folha segue aberta na mesma função, o "Salvo" fica e os botões mudam', async () => {
  const { clique, depois, novasProps } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  await depois()
  assert.ok(texto().includes('Salvo. Ligada para todos.'))
  assert.ok(botao('Ligar para todos'), 'antes da página nova, a folha ainda mostra o estado de antes')
  await novasProps(FUNCOES.map(f => f.nome === 'Agenda de entregas' ? { ...f, estado: 'todos', idsMarcados: [] } : f))
  await depois()
  assert.equal(dialogos().length, 1, 'a folha segue aberta')
  assert.ok(texto().includes('Agenda de entregas'))
  assert.ok(texto().includes('Todos veem'), 'a situação da folha é a nova')
  assert.ok(texto().includes('Salvo. Ligada para todos.'), 'o Salvo continua')
  assert.equal(botao('Ligar para todos'), undefined, 'o botão que acabou de valer some')
  assert.ok(botao('Desligar'))
  assert.equal(botao('Fechar')?.disabled, false)
})

// ---- Grupos na folha (B2) ----
const interruptorDe = (grupo: string, funcao = 'Agenda de entregas') => document.querySelector<HTMLButtonElement>(`button[aria-label="${grupo} vê ${funcao}"]`)
const linhaDoGrupo = (grupo: string) => interruptorDe(grupo)?.closest('li') ?? null
const textoDaLinha = (grupo: string) => linhaDoGrupo(grupo)?.textContent ?? null
const campoDaFolha = (rotulo: string) => document.querySelector<HTMLSelectElement & HTMLInputElement>(`[data-slot="dialog-content"] [aria-label="${rotulo}"]`)!
const contadorDeGrupos = () => [...document.querySelectorAll('[role="status"]')].map(e => e.textContent).find(t => /grupos$/.test(t ?? ''))
const faixas = () => [...document.querySelectorAll('[data-slot="dialog-content"] li[data-conta]')].map(e => e.textContent)

async function abrirAgenda(extra?: Parameters<typeof montar>) {
  const m = await montar(...(extra ?? []))
  await m.clique(linha('Agenda de entregas'))
  return m
}

test('a folha lista os grupos de todas as Contas, por Conta, com "Vê" e "Não vê" e o contador "X de Y grupos"', async () => {
  await abrirAgenda()
  assert.ok(texto().includes('Quem vê'))
  assert.ok(texto().includes('O grupo que você ligar passa a ver a função em até 30 segundos. Se desligar, ele deixa de ver.'))
  assert.deepEqual(faixas(), ['Conta 1', 'Conta 2', 'Conta 3', 'Conta 4', 'Conta 5', 'Conta 6'])
  assert.equal(textoDaLinha('Grupo 1'), 'Grupo 1Vê')
  assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Não vê')
  assert.equal(interruptorDe('Grupo 1')?.getAttribute('aria-checked'), 'true')
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'false')
  assert.equal(contadorDeGrupos(), '30 de 30 grupos')
})

test('com a função em "todos" não há interruptor: cada grupo diz "Todos veem" e a folha explica como escolher grupo a grupo', async () => {
  const { clique } = await montar()
  await clique(linha('Pedido com vários itens'))
  assert.equal(document.querySelectorAll('[data-slot="dialog-content"] button[role="switch"]').length, 0)
  assert.ok(texto().includes('Todos os grupos já veem esta função. Para escolher grupo a grupo, desligue primeiro.'))
  assert.ok((document.querySelector('[data-slot="dialog-content"] li[data-grupo]')?.textContent ?? '').includes('Todos veem'))
})

test('mexer no interruptor grava direto, sem confirmação, e envia só a função, o grupo e o valor novo', async () => {
  const { clique } = await abrirAgenda()
  await clique(interruptorDe('Grupo 5'))
  await clique(interruptorDe('Grupo 1'))
  assert.deepEqual(alternarGrupo.mock.calls.map(c => c.arguments), [
    [{ chave: 'agenda', grupoId: 'g5', ligado: true }],
    [{ chave: 'agenda', grupoId: 'g1', ligado: false }],
  ])
  assert.equal(dialogos().length, 1, 'nenhuma janela de confirmação')
})

test('enquanto grava: "Salvando" ao lado daquele grupo, só o interruptor dele trava, e os botões da função também', async () => {
  let liberar: () => void = () => {}
  respostaGrupo = () => new Promise<Resposta>(r => { liberar = () => r({ ok: true }) })
  const { clique } = await abrirAgenda()
  await clique(interruptorDe('Grupo 5'))
  assert.ok((textoDaLinha('Grupo 5') ?? '').includes('Salvando'))
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-disabled'), 'true')
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'true', 'mostra o valor pedido')
  assert.equal(interruptorDe('Grupo 6')?.getAttribute('aria-disabled'), null, 'o interruptor de outro grupo segue livre')
  assert.equal(botao('Ligar para todos')?.disabled, true)
  assert.equal(botao('Desligar')?.disabled, true)
  await clique(interruptorDe('Grupo 5'))
  assert.equal(alternarGrupo.mock.callCount(), 1, 'o segundo clique não envia de novo')
  const { act } = await import('react')
  await act(async () => { liberar(); await esperar(30) })
  assert.equal(botao('Ligar para todos')?.disabled, false)
})

test('depois de gravar: "Salvo" ao lado do grupo certo, com o valor novo, e só nele', async () => {
  const { clique } = await abrirAgenda()
  await clique(interruptorDe('Grupo 5'))
  assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo')
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'true')
  assert.equal(textoDaLinha('Grupo 6'), 'Grupo 6Não vê')
})

test('recusa da action: o interruptor volta ao valor de antes, a faixa com o motivo fica junto do grupo, e Tentar de novo repete o pedido', async () => {
  respostaGrupo = async () => ({ ok: false, erro: 'Grupo não encontrado' })
  const { clique } = await abrirAgenda()
  await clique(interruptorDe('Grupo 5'))
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'false')
  const faixa = linhaDoGrupo('Grupo 5')?.querySelector('[role="alert"] p')?.textContent
  assert.equal(faixa, 'Não deu para salvar: Grupo não encontrado. Nada mudou. Tente de novo.')
  assert.equal(textoDaLinha('Grupo 6')?.includes('Não deu para salvar'), false)
  respostaGrupo = PADRAO
  await clique(botao('Tentar de novo'))
  assert.equal(alternarGrupo.mock.callCount(), 2)
  assert.deepEqual(alternarGrupo.mock.calls[1].arguments, [{ chave: 'agenda', grupoId: 'g5', ligado: true }])
  assert.equal(linhaDoGrupo('Grupo 5')?.querySelector('[role="alert"]'), null, 'o erro sai ao dar certo')
  assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo')
})

test('falha inesperada ao marcar grupo (a action lança): frase de nada mudou e o interruptor volta', async () => {
  respostaGrupo = async () => { throw new Error('banco fora') }
  const { clique } = await abrirAgenda()
  await clique(interruptorDe('Grupo 5'))
  assert.equal(linhaDoGrupo('Grupo 5')?.querySelector('[role="alert"] p')?.textContent, 'Não deu para salvar. Nada mudou. Tente de novo.')
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'false')
})

test('filtros de grupo: Conta (o select mostra o nome), quem vê ou não vê e busca, com o contador', async () => {
  await abrirAgenda()
  const opcoes = [...campoDaFolha('Conta').options].map(o => o.textContent)
  assert.deepEqual(opcoes, ['Todas as Contas', 'Conta 1', 'Conta 2', 'Conta 3', 'Conta 4', 'Conta 5', 'Conta 6'])
  await escolher(campoDaFolha('Conta'), 'c2')
  assert.equal(contadorDeGrupos(), '5 de 30 grupos')
  assert.deepEqual(faixas(), ['Conta 2'])
  await escolher(campoDaFolha('Conta'), '')
  await escolher(campoDaFolha('Vê ou não vê'), 'sim')
  assert.equal(contadorDeGrupos(), '4 de 30 grupos')
  await escolher(campoDaFolha('Vê ou não vê'), 'nao')
  assert.equal(contadorDeGrupos(), '26 de 30 grupos')
  await escolher(campoDaFolha('Vê ou não vê'), '')
  await digitar(campoDaFolha('Buscar grupo'), 'grupo 12')
  assert.equal(contadorDeGrupos(), '1 de 30 grupos')
  assert.ok(interruptorDe('Grupo 12'))
  await digitar(campoDaFolha('Buscar grupo'), 'nenhum')
  assert.equal(contadorDeGrupos(), '0 de 30 grupos')
  assert.ok(texto().includes('Nada encontrado com esses filtros'))
})

test('os campos de filtro de grupo têm 44 px no celular, como os da lista', async () => {
  await abrirAgenda()
  for (const rotulo of ['Conta', 'Vê ou não vê', 'Buscar grupo']) assert.ok(campoDaFolha(rotulo).className.includes('max-md:h-11'), rotulo)
})

test('a página manda funções novas depois de marcar: a folha segue aberta, o "Salvo" do grupo fica e a situação da folha acompanha', async () => {
  const { clique, depois, novasProps } = await abrirAgenda()
  await clique(interruptorDe('Grupo 5'))
  const dialogo = () => document.querySelector('[data-slot="dialog-content"]')?.textContent ?? ''
  assert.ok(dialogo().includes('4 de 30 grupos veem'), 'antes da página nova, a situação ainda é a de antes')
  await novasProps(FUNCOES.map(f => f.nome === 'Agenda de entregas' ? { ...f, idsMarcados: ['g1', 'g2', 'g3', 'g4', 'g5'] } : f))
  await depois()
  assert.equal(dialogos().length, 1)
  assert.ok(dialogo().includes('5 de 30 grupos veem'), 'a situação da folha é a nova')
  assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo')
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'true')
})

test('o "Salvo" do grupo some depois de alguns segundos e o rótulo volta, com o valor novo', async () => {
  const { MS_DO_SALVO } = await import('./use-gravacao-de-grupos')
  const { act } = await import('react')
  await abrirAgenda()
  // Só o relógio que o "Salvo" usa; sem espera real. Ligado depois de abrir a folha, que também espera animação.
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await clicar(interruptorDe('Grupo 5'))
    assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo')
    await act(async () => { mock.timers.tick(MS_DO_SALVO - 1) })
    assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo', 'ainda dentro do prazo')
    await act(async () => { mock.timers.tick(1) })
    assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Vê')
  } finally {
    mock.timers.reset()
  }
})

test('enquanto "Ligar para todos" ou "Desligar" envia, os interruptores de grupo também travam, sem mostrar "Salvando"', async () => {
  let liberar: () => void = () => {}
  respostaEstado = () => new Promise<Resposta>(r => { liberar = () => r({ ok: true }) })
  const { clique } = await abrirAgenda()
  await clique(botao('Desligar'))
  await clique(botaoQueConfirma())
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-disabled'), 'true')
  assert.equal(interruptorDe('Grupo 1')?.getAttribute('aria-disabled'), 'true')
  assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Não vê', 'travado não é o mesmo que gravando')
  await clique(interruptorDe('Grupo 5'))
  assert.equal(alternarGrupo.mock.callCount(), 0, 'o clique no interruptor travado não envia nada')
  const { act } = await import('react')
  await act(async () => { liberar(); await esperar(30) })
  assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-disabled'), null, 'destrava quando a gravação termina')
})

test('com o filtro "Só quem vê", o grupo que acabou de ser desmarcado fica na lista com o "Salvo" e só depois some', async () => {
  const { MS_DO_SALVO } = await import('./use-gravacao-de-grupos')
  const { act } = await import('react')
  const { novasProps } = await abrirAgenda()
  await escolher(campoDaFolha('Vê ou não vê'), 'sim')
  assert.equal(contadorDeGrupos(), '4 de 30 grupos')
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await clicar(interruptorDe('Grupo 1'))
    // A página já trouxe o estado novo (Grupo 1 deixou de ver): pelo filtro ele sairia, mas o "Salvo" dele está na tela.
    await novasProps(FUNCOES.map(f => f.nome === 'Agenda de entregas' ? { ...f, idsMarcados: ['g2', 'g3', 'g4'] } : f))
    assert.equal(textoDaLinha('Grupo 1'), 'Grupo 1Salvo')
    assert.equal(contadorDeGrupos(), '4 de 30 grupos')
    await act(async () => { mock.timers.tick(MS_DO_SALVO) })
    assert.equal(linhaDoGrupo('Grupo 1'), null, 'passado o "Salvo", o grupo obedece ao filtro')
    assert.equal(contadorDeGrupos(), '3 de 30 grupos')
  } finally {
    mock.timers.reset()
  }
})

// Teste de proteção (sem vermelho antes): o hook guarda um pedido e um "Salvo" por grupo. Fica vermelho se o "Salvo"
// for um valor só da tela (o de A iria para B) ou se o pedido de A for perdido quando B grava.
test('dois grupos mexidos em sequência rápida: cada um com o seu "Salvando", o seu "Salvo" e o seu tempo', async () => {
  const { MS_DO_SALVO } = await import('./use-gravacao-de-grupos')
  const { act } = await import('react')
  const liberar: Record<string, () => void> = {}
  respostaGrupo = (e: unknown) => new Promise<Resposta>(r => { liberar[(e as { grupoId: string }).grupoId] = () => r({ ok: true }) })
  await abrirAgenda()
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await clicar(interruptorDe('Grupo 5'))
    await clicar(interruptorDe('Grupo 6'))
    assert.equal(alternarGrupo.mock.callCount(), 2, 'o segundo grupo não esperou o primeiro')
    assert.ok(textoDaLinha('Grupo 5')?.includes('Salvando') && textoDaLinha('Grupo 6')?.includes('Salvando'))
    // B termina primeiro: o "Salvo" é só dele, e A segue gravando com o valor pedido.
    await act(async () => { liberar.g6() })
    assert.equal(textoDaLinha('Grupo 6'), 'Grupo 6Salvo')
    assert.ok(textoDaLinha('Grupo 5')?.includes('Salvando'))
    assert.equal(interruptorDe('Grupo 5')?.getAttribute('aria-checked'), 'true', 'o pedido de A não se perdeu')
    // Passa um tempo e A termina: o "Salvo" de A conta a partir de agora, não a partir do de B.
    await act(async () => { mock.timers.tick(1000) })
    await act(async () => { liberar.g5() })
    assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo')
    assert.equal(textoDaLinha('Grupo 6'), 'Grupo 6Salvo')
    await act(async () => { mock.timers.tick(MS_DO_SALVO - 1000) })
    assert.equal(textoDaLinha('Grupo 6'), 'Grupo 6Vê', 'o "Salvo" de B acabou no tempo dele')
    assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Salvo', 'o de A ainda tem 1 s')
    await act(async () => { mock.timers.tick(1000) })
    assert.equal(textoDaLinha('Grupo 5'), 'Grupo 5Vê')
  } finally {
    mock.timers.reset()
  }
})

test('a mensagem "Salvo." da função some quando se começa a gravar um grupo, para não contradizer a situação', async () => {
  let liberar: () => void = () => {}
  const { clique, depois } = await abrirAgenda()
  await clique(botao('Desligar'))
  await clique(botaoQueConfirma())
  await depois()
  assert.ok(texto().includes('Salvo. Desligada.'))
  respostaGrupo = () => new Promise<Resposta>(r => { liberar = () => r({ ok: true }) })
  await clique(interruptorDe('Grupo 5'))
  assert.equal(texto().includes('Salvo. Desligada.'), false, 'some ao começar a gravar o grupo, não só ao terminar')
  const { act } = await import('react')
  await act(async () => { liberar(); await esperar(30) })
  assert.equal(texto().includes('Salvo. Desligada.'), false)
})
