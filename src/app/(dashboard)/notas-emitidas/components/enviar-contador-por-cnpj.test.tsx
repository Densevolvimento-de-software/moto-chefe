// Diálogo "Enviar ao contador" de grupo com 2 ou mais CNPJs (#629, variante B): uma linha por CNPJ, um pedido por CNPJ, "Enviar todos" em
// fila (um por vez, na ordem) que se pode parar. A rede (fetch) é a fronteira de fora: cada pedido fica pendente até o teste responder.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { DEPOIS_DA_ANIMACAO_MS, apertarEscape, botao, clicar, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import type { LinhaDoCnpj, ResumoPorCnpj } from './enviar-contador-por-cnpj'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const roteador = { refresh: mock.fn() }
const mocks = [mock.module('next/navigation', { namedExports: { useRouter: () => roteador } })]
after(() => { for (const m of mocks) m.restore() })

type Pedido = { corpo: { email: string; de: string; ate: string; cnpjGrupoId?: string }; responder: (status: number, corpo: unknown) => void }
const pedidos: Pedido[] = []
const fetchOriginal = globalThis.fetch
globalThis.fetch = (async (_url: string, init: RequestInit) =>
  new Promise(resolve => pedidos.push({
    corpo: JSON.parse(String(init.body)),
    responder: (status, corpo) => resolve({ ok: status < 400, json: async () => corpo } as Response),
  }))) as typeof fetch
after(() => { globalThis.fetch = fetchOriginal })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  pedidos.length = 0
  roteador.refresh.mock.resetCalls()
  for (const d of montados.splice(0)) await d()
})

const linha = (o: Partial<LinhaDoCnpj>): LinhaDoCnpj => ({
  id: 'id-a', razao: 'Horizonte Veículos Ltda.', cnpj: '11.222.333/0001-81', ativo: true, autorizadas: 41, canceladas: 2,
  tamanho: { texto: 'cerca de 1 MB', porLink: false }, emailSalvo: 'contabil@escritorio.test', ultimoEnvio: '01/12/2026, 38 notas', ...o,
})
const A = linha({})
const B = linha({ id: 'id-b', razao: 'Horizonte Peças Ltda.', cnpj: '45.997.418/0001-53', autorizadas: 12, canceladas: 0, emailSalvo: 'fiscal@assessoria.test', ultimoEnvio: null,
  tamanho: { texto: 'menos de 1 MB', porLink: false } })
const C = linha({ id: 'id-c', razao: 'Horizonte Vila Nova Ltda.', cnpj: '07.526.557/0001-00', autorizadas: 3, canceladas: 1, emailSalvo: 'vila@escritorio.test' })
const resumoDe = (linhas: LinhaDoCnpj[], extra: Partial<ResumoPorCnpj> = {}): ResumoPorCnpj =>
  ({ chave: '|', de: '2026-12-01', ate: '2026-12-16', periodo: '01/12/2026 a 16/12/2026', linhas, envioAntigo: null, ...extra })

async function abrir(linhas: LinhaDoCnpj[], extra: Partial<ResumoPorCnpj> = {}) {
  const { EnviarContadorPorCnpj } = await import('./enviar-contador-por-cnpj')
  const t = await montarDialogo(EnviarContadorPorCnpj, { resumo: resumoDe(linhas, extra) })
  montados.push(t.desmontar)
  await t.clique('Enviar ao contador')
  const linhaDe = (razao: string) => {
    const achada = [...document.querySelectorAll('li')].find(li => li.textContent?.includes(razao))
    assert.ok(achada, `a linha de "${razao}" não está na tela`)
    return achada
  }
  const campo = (razao: string) => document.querySelector(`input[aria-label="E-mail do contador, ${razao}"]`) as HTMLInputElement
  // Texto do botão da linha: o do primeiro botão dela.
  const rotulo = (razao: string) => linhaDe(razao).querySelector('button')!.textContent?.trim()
  const botaoDe = (razao: string) => linhaDe(razao).querySelector('button') as HTMLButtonElement
  const apertar = (el: Element | null | undefined) => t.act(async () => { clicar(el); await esperar(10) })
  const responder = (i: number, status: number, corpo: unknown) => t.act(async () => { pedidos[i].responder(status, corpo); await esperar(10) })
  const digitar = (razao: string, valor: string) => t.act(async () => {
    const c = campo(razao)
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(c, valor)
    c.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
  return { ...t, linhaDe, campo, rotulo, botaoDe, apertar, responder, digitar }
}
const OK = { ok: true, modo: 'anexo', notas: 43, faltaram: 0 }

test('uma linha por CNPJ com razão, CNPJ, notas, tamanho, e-mail e último envio; o nome do CNPJ está no nome acessível do campo e do botão', async () => {
  const t = await abrir([A, B])
  assert.equal(document.querySelectorAll('li').length, 2)
  const texto = t.linhaDe('Horizonte Veículos Ltda.').textContent ?? ''
  for (const frase of ['11.222.333/0001-81', '41 autorizadas e 2 canceladas, cerca de 1 MB', 'Último envio: 01/12/2026, 38 notas']) assert.ok(texto.includes(frase), frase)
  assert.match(t.linhaDe('Horizonte Peças Ltda.').textContent ?? '', /Último envio: nenhum ainda/)
  assert.match(textoDaTela(), /01\/12\/2026 a 16\/12\/2026/)
  assert.equal(t.campo('Horizonte Peças Ltda.').value, 'fiscal@assessoria.test')
  assert.equal(t.botaoDe('Horizonte Veículos Ltda.').getAttribute('aria-label'), 'Enviar 43 notas, Horizonte Veículos Ltda.')
  assert.equal(t.rotulo('Horizonte Peças Ltda.'), 'Enviar 12 notas')
})

test('sem nota no período o botão é "Nenhuma nota" e fica travado; sem e-mail fica travado e pede o e-mail; CNPJ inativo com nota tem selo e envia', async () => {
  const t = await abrir([A, linha({ ...B, autorizadas: 0 }), linha({ ...C, emailSalvo: null }), linha({ id: 'id-d', razao: 'Horizonte Serra Ltda.', cnpj: '33.000.167/0001-01', ativo: false })])
  assert.deepEqual([t.rotulo('Horizonte Peças Ltda.'), t.botaoDe('Horizonte Peças Ltda.').disabled], ['Nenhuma nota', true])
  assert.deepEqual([t.botaoDe('Horizonte Vila Nova Ltda.').disabled, t.linhaDe('Horizonte Vila Nova Ltda.').textContent?.includes('Preencha o e-mail para enviar.')], [true, true])
  assert.match(t.linhaDe('Horizonte Serra Ltda.').textContent ?? '', /Inativo/)
  assert.equal(t.botaoDe('Horizonte Serra Ltda.').disabled, false)
  assert.doesNotMatch(t.linhaDe('Horizonte Veículos Ltda.').textContent ?? '', /Inativo/)
  await t.digitar('Horizonte Vila Nova Ltda.', 'vila@escritorio.test')
  assert.equal(t.botaoDe('Horizonte Vila Nova Ltda.').disabled, false)
})

test('enviar uma linha pede com o CNPJ e o e-mail dela, mostra "Enviando…", e o sucesso aparece na própria linha, com "por link" e o que faltou', async () => {
  const t = await abrir([A, B])
  await t.digitar('Horizonte Peças Ltda.', 'novo@assessoria.test')
  await t.apertar(t.botaoDe('Horizonte Peças Ltda.'))
  assert.deepEqual(pedidos.map(p => p.corpo), [{ email: 'novo@assessoria.test', de: '2026-12-01', ate: '2026-12-16', cnpjGrupoId: 'id-b' }])
  assert.equal(t.rotulo('Horizonte Peças Ltda.'), 'Enviando…')
  assert.equal(t.campo('Horizonte Peças Ltda.').disabled, true)
  await t.responder(0, 200, { ok: true, modo: 'link', notas: 12, faltaram: 2 })
  assert.equal(t.rotulo('Horizonte Peças Ltda.'), 'Enviado')
  assert.equal(t.botaoDe('Horizonte Peças Ltda.').disabled, true)
  assert.equal(t.linhaDe('Horizonte Peças Ltda.').querySelector('[role="status"]')?.textContent,
    '12 notas enviadas para novo@assessoria.test, por link. 2 arquivos não estavam disponíveis; a lista foi no zip.')
  assert.equal(t.linhaDe('Horizonte Veículos Ltda.').querySelector('[role="status"], [role="alert"]'), null, 'a outra linha não muda')
  assert.equal(roteador.refresh.mock.callCount(), 1)
})

test('"Enviar todos" roda um por vez, na ordem; cada pedido leva o CNPJ e o e-mail da própria linha; a falha do 1º não para o 2º', async () => {
  const t = await abrir([A, B, C])
  await t.apertar(botao('Enviar todos (3)'))
  assert.equal(pedidos.length, 1, 'só o 1º foi pedido')
  assert.deepEqual([t.rotulo('Horizonte Veículos Ltda.'), t.rotulo('Horizonte Peças Ltda.'), t.rotulo('Horizonte Vila Nova Ltda.')], ['Enviando…', 'Na fila…', 'Na fila…'])
  assert.match(textoDaTela(), /Um CNPJ por vez, na ordem\./)
  assert.equal(botao('Enviar todos (3)'), undefined)

  await t.responder(0, 502, { error: 'O e-mail não saiu. Tente de novo em alguns minutos.' })
  assert.equal(pedidos.length, 2, 'o 2º entrou depois da falha do 1º')
  assert.equal(t.rotulo('Horizonte Veículos Ltda.'), 'Tentar de novo')
  assert.equal(t.linhaDe('Horizonte Veículos Ltda.').querySelector('[role="alert"]')?.textContent, 'O e-mail não saiu. Tente de novo em alguns minutos.')
  await t.responder(1, 200, OK)
  assert.equal(pedidos.length, 3, 'o 3º só entrou depois do 2º')
  await t.responder(2, 200, OK)

  assert.deepEqual(pedidos.map(p => [p.corpo.cnpjGrupoId, p.corpo.email]), [['id-a', 'contabil@escritorio.test'], ['id-b', 'fiscal@assessoria.test'], ['id-c', 'vila@escritorio.test']])
  assert.deepEqual([t.rotulo('Horizonte Peças Ltda.'), t.rotulo('Horizonte Vila Nova Ltda.')], ['Enviado', 'Enviado'])
  assert.equal(roteador.refresh.mock.callCount(), 2, 'a página atualiza depois de cada envio que deu certo')
})

test('"Parar a fila" solta só quem espera: o que está enviando termina, e quem foi solto volta a poder enviar', async () => {
  const t = await abrir([A, B, C])
  await t.apertar(botao('Enviar todos (3)'))
  await t.apertar(botao('Parar a fila'))
  assert.deepEqual([t.rotulo('Horizonte Veículos Ltda.'), t.rotulo('Horizonte Peças Ltda.'), t.rotulo('Horizonte Vila Nova Ltda.')], ['Enviando…', 'Enviar 12 notas', 'Enviar 4 notas'])
  assert.equal(botao('Parar a fila'), undefined)
  await t.responder(0, 200, OK)
  assert.equal(pedidos.length, 1, 'ninguém mais entrou')
  assert.equal(t.rotulo('Horizonte Veículos Ltda.'), 'Enviado')
  assert.equal(t.botaoDe('Horizonte Peças Ltda.').disabled, false)
})

test('"Enviar todos" só com 2 ou mais prontos; quem está sem e-mail fica de fora, o rodapé diz quantos, e libera ao digitar', async () => {
  const sem = linha({ ...C, emailSalvo: '' })
  const t = await abrir([A, sem])
  assert.equal(botao('Enviar todos (1)'), undefined)
  assert.equal(botao('Enviar todos (2)'), undefined)
  await t.digitar('Horizonte Vila Nova Ltda.', 'vila@escritorio.test')
  assert.ok(botao('Enviar todos (2)'))
  await t.desmontar()

  const t3 = await abrir([A, B, sem])
  assert.ok(botao('Enviar todos (2)'))
  assert.match(textoDaTela(), /1 CNPJ sem e-mail fica de fora do envio de todos\./)
  await t3.digitar('Horizonte Vila Nova Ltda.', 'vila@escritorio.test')
  assert.ok(botao('Enviar todos (3)'))
  assert.doesNotMatch(textoDaTela(), /de fora do envio de todos/)
})

test('o e-mail enviado é o do campo quando a linha entra na fila, e o campo trava a partir daí', async () => {
  const t = await abrir([A, B])
  await t.apertar(t.botaoDe('Horizonte Veículos Ltda.'))
  await t.digitar('Horizonte Peças Ltda.', 'a-tempo@assessoria.test')
  await t.apertar(t.botaoDe('Horizonte Peças Ltda.'))
  assert.equal(t.rotulo('Horizonte Peças Ltda.'), 'Na fila…')
  assert.equal(t.campo('Horizonte Peças Ltda.').disabled, true)
  await t.responder(0, 200, OK)
  assert.equal(pedidos[1].corpo.email, 'a-tempo@assessoria.test')
})

test('não fecha enquanto envia ou espera na fila; depois de terminar, fecha', async () => {
  const t = await abrir([A, B])
  await t.apertar(botao('Enviar todos (2)'))
  assert.equal((botao('Fechar') as HTMLButtonElement).disabled, true)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(dialogoAberto(), true)
  await t.responder(0, 200, OK)
  await t.responder(1, 200, OK)
  assert.equal((botao('Fechar') as HTMLButtonElement).disabled, false)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(dialogoAberto(), false)
})

test('e-mail digitado em outra linha e o resultado das já enviadas sobrevivem à página nova que o servidor manda depois de cada envio', async () => {
  const t = await abrir([A, B])
  await t.digitar('Horizonte Peças Ltda.', 'digitado@assessoria.test')
  await t.apertar(t.botaoDe('Horizonte Veículos Ltda.'))
  await t.responder(0, 200, OK)
  // O router.refresh() traz props novas: o "Último envio" e o e-mail salvo de A mudaram.
  await t.redesenhar({ resumo: resumoDe([linha({ ...A, ultimoEnvio: '16/12/2026, 43 notas' }), B]) })
  assert.equal(t.campo('Horizonte Peças Ltda.').value, 'digitado@assessoria.test')
  assert.equal(t.rotulo('Horizonte Veículos Ltda.'), 'Enviado')
  assert.match(t.linhaDe('Horizonte Veículos Ltda.').textContent ?? '', /Último envio: 16\/12\/2026, 43 notas/)
  assert.ok(t.linhaDe('Horizonte Veículos Ltda.').querySelector('[role="status"]'))
})

// `chave` são os parâmetros crus da URL: o período de novembro só chega com `de` e `ate` escolhidos, e a chave muda junto.
const NOVEMBRO = { chave: '2026-11-01|2026-11-30', de: '2026-11-01', ate: '2026-11-30', periodo: '01/11/2026 a 30/11/2026' }
// Virada do dia sem `de`/`ate` na URL: a página recalcula `ate` (hoje) a cada render, mas a chave não muda.
const VIRADA = { ate: '2026-12-17', periodo: '01/12/2026 a 17/12/2026' }

test('trocar o período durante a fila fecha o diálogo e para a fila; reaberto, o envio leva o período novo', async () => {
  const t = await abrir([A, B])
  await t.apertar(botao('Enviar todos (2)'))
  await t.redesenhar({ resumo: resumoDe([A, B], NOVEMBRO) })
  await t.responder(0, 200, OK)
  assert.equal(pedidos.length, 1, 'o 2º pedido não sai com o período antigo')
  assert.equal(dialogoAberto(), false)

  await t.clique('Enviar ao contador')
  assert.match(textoDaTela(), /01\/11\/2026 a 30\/11\/2026/)
  await t.apertar(t.botaoDe('Horizonte Peças Ltda.'))
  assert.deepEqual(pedidos.map(p => p.corpo), [
    { email: 'contabil@escritorio.test', de: '2026-12-01', ate: '2026-12-16', cnpjGrupoId: 'id-a' },
    { email: 'fiscal@assessoria.test', de: '2026-11-01', ate: '2026-11-30', cnpjGrupoId: 'id-b' },
  ])
})

test('virada do dia sem parâmetro na URL durante a fila: o diálogo fica aberto, a fila vai até o fim e cada pedido leva o período de quando foi enfileirado', async () => {
  const t = await abrir([A, B, C])
  await t.apertar(botao('Enviar todos (3)'))
  await t.redesenhar({ resumo: resumoDe([A, B, C], VIRADA) })
  await t.responder(0, 200, OK)
  assert.equal(dialogoAberto(), true, 'a virada do dia não fecha o diálogo')
  assert.equal(pedidos.length, 2, 'o 2º pedido entrou depois do 1º')
  await t.responder(1, 200, OK)
  await t.responder(2, 200, OK)
  assert.deepEqual(pedidos.map(p => [p.corpo.cnpjGrupoId, p.corpo.de, p.corpo.ate]), [['id-a', '2026-12-01', '2026-12-16'], ['id-b', '2026-12-01', '2026-12-16'], ['id-c', '2026-12-01', '2026-12-16']])
  assert.deepEqual([A, B, C].map(l => t.rotulo(l.razao!)), ['Enviado', 'Enviado', 'Enviado'])
})

test('linha enfileirada depois da virada do dia, com outra já em curso, leva o período do momento em que entrou na fila', async () => {
  const t = await abrir([A, B])
  await t.apertar(t.botaoDe('Horizonte Veículos Ltda.'))
  await t.redesenhar({ resumo: resumoDe([A, B], VIRADA) })
  assert.equal(dialogoAberto(), true, 'a virada do dia não fecha o diálogo')
  await t.apertar(t.botaoDe('Horizonte Peças Ltda.'))
  await t.responder(0, 200, OK)
  assert.deepEqual(pedidos.map(p => [p.corpo.cnpjGrupoId, p.corpo.ate]), [['id-a', '2026-12-16'], ['id-b', '2026-12-17']])
})

test('sair da tela com a fila andando: o pedido em curso termina e nenhum outro sai', async () => {
  const t = await abrir([A, B, C])
  await t.apertar(botao('Enviar todos (3)'))
  await t.desmontar()
  await t.responder(0, 200, OK)
  assert.equal(pedidos.length, 1)
})

test('linha que chega nas props durante um envio e é enviada em seguida sai com o total dela, sem erro', async () => {
  const t = await abrir([A, B])
  await t.apertar(t.botaoDe('Horizonte Veículos Ltda.'))
  const serra = linha({ id: 'id-d', razao: 'Horizonte Serra Ltda.', cnpj: '33.000.167/0001-01', autorizadas: 5, canceladas: 0, emailSalvo: 'serra@escritorio.test' })
  await t.redesenhar({ resumo: resumoDe([A, B, serra]) })
  await t.apertar(t.botaoDe('Horizonte Serra Ltda.'))
  await t.responder(0, 200, OK)
  assert.deepEqual(pedidos.map(p => p.corpo.cnpjGrupoId), ['id-a', 'id-d'])
  await t.responder(1, 200, { ok: true, modo: 'anexo', faltaram: 0 })
  assert.equal(t.rotulo('Horizonte Serra Ltda.'), 'Enviado')
  assert.equal(t.linhaDe('Horizonte Serra Ltda.').querySelector('[role="status"]')?.textContent, '5 notas enviadas para serra@escritorio.test.')
})

test('o aviso do envio de antes da separação por CNPJ aparece só quando a página o manda', async () => {
  const t = await abrir([A, B], { envioAntigo: '01/12/2026, para contabil@escritorio.test, 38 notas' })
  assert.match(textoDaTela(), /O último envio antes da separação por CNPJ foi do grupo inteiro: 01\/12\/2026, para contabil@escritorio\.test, 38 notas\./)
  await t.desmontar()
  await abrir([A, B])
  assert.doesNotMatch(textoDaTela(), /antes da separação por CNPJ/)
})
