// Botões da tela de Notas Recebidas com 1 CNPJ (#629, guarda da tela de hoje): "Atualizar leitura da SEFAZ" e "Reler os últimos 90 dias" leem
// o único CNPJ do grupo (a action sem CNPJ), travam enquanto a janela de 1 hora está fechada e liberam sozinhos na hora. A action é a fronteira.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'

const { desmontar: desmontarDom } = montarDom()

type Resultado = { ok: boolean; mensagem: string; janelaIntacta?: true }
const chamadas: { args: unknown[]; resolver: (r: Resultado) => void }[] = []
const mocks = [
  mock.module('../actions', {
    namedExports: { atualizarLeituraSefaz: (...args: unknown[]) => new Promise<Resultado>(resolver => chamadas.push({ args, resolver })) },
  }),
]
after(() => { mocks.forEach(m => m.restore()); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  chamadas.length = 0
  mock.timers.reset()
  for (const desmontar of montados.splice(0)) await desmontar()
})

type Props = { proximaConsultaEmIso: string | null; liberadoNoServidor: boolean }

async function montar(props: Props) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { AtualizarSefaz } = await import('./atualizar-sefaz')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  // Props novas no mesmo componente: o que a página manda de novo depois de uma leitura (a deste usuário ou a de outra pessoa).
  const renderizar = (novas: Props) => act(async () => { root.render(createElement(AtualizarSefaz, novas)) })
  await renderizar(props)
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const botoes = () => [...container.querySelectorAll('button')]
  const botao = (parte: string) => {
    const achado = botoes().find(b => b.textContent?.includes(parte))
    assert.ok(achado, `botão "${parte}" não está na tela`)
    return achado
  }
  const clicar = (b: HTMLButtonElement) => act(async () => { b.click() })
  return { act, container, botoes, botao, clicar, renderizar }
}

test('janela liberada: os dois botões leem o único CNPJ do grupo, sem mandar CNPJ à action', async () => {
  const t = await montar({ proximaConsultaEmIso: null, liberadoNoServidor: true })
  assert.deepEqual(t.botoes().map(b => [b.textContent, b.disabled]), [['Atualizar leitura da SEFAZ', false], ['Reler os últimos 90 dias', false]])
  await t.clicar(t.botao('Atualizar leitura'))
  assert.deepEqual(chamadas.map(c => c.args), [[false]])
  await t.act(async () => { chamadas[0].resolver({ ok: true, mensagem: 'Nenhum documento novo na SEFAZ.' }) })
  await t.clicar(t.botao('Reler os últimos'))
  assert.deepEqual(chamadas.map(c => c.args), [[false]], 'depois de uma leitura a janela fecha e o botão não chama de novo')
})

// Recusa que vem antes da janela (sem permissão, CNPJ recusado ou inativo) não gasta a hora: as props da página voltam iguais e nada destravaria os botões.
test('recusa que não gastou a janela mostra a frase e deixa os botões liberados; a que gastou trava', async () => {
  const t = await montar({ proximaConsultaEmIso: null, liberadoNoServidor: true })
  await t.clicar(t.botao('Atualizar leitura'))
  await t.act(async () => { chamadas[0].resolver({ ok: false, mensagem: 'Recusa sem gastar a janela.', janelaIntacta: true }) })
  assert.match(t.container.textContent ?? '', /Recusa sem gastar a janela\./)
  assert.deepEqual(t.botoes().map(b => b.disabled), [false, false])
  await t.clicar(t.botao('Atualizar leitura'))
  await t.act(async () => { chamadas[1].resolver({ ok: false, mensagem: 'Falha depois da janela.' }) })
  assert.deepEqual(t.botoes().map(b => b.disabled), [true, true])
})

test('Reler os últimos 90 dias manda desdeZero, e o resultado aparece embaixo com os botões travados', async () => {
  const t = await montar({ proximaConsultaEmIso: null, liberadoNoServidor: true })
  await t.clicar(t.botao('Reler os últimos'))
  assert.deepEqual(chamadas.map(c => c.args), [[true]])
  assert.deepEqual(t.botoes().map(b => [b.textContent, b.disabled]), [['Atualizar leitura da SEFAZ', true], ['Relendo os últimos 90 dias…', true]])
  await t.act(async () => { chamadas[0].resolver({ ok: true, mensagem: '3 documentos lidos da SEFAZ.' }) })
  assert.match(t.container.textContent ?? '', /3 documentos lidos da SEFAZ\./)
  assert.deepEqual(t.botoes().map(b => b.disabled), [true, true])
})

test('janela fechada: o rótulo diz a hora de liberar (Brasília) e os dois botões ficam desabilitados', async () => {
  const t = await montar({ proximaConsultaEmIso: '2026-12-15T14:31:00.000Z', liberadoNoServidor: false })
  assert.deepEqual(t.botoes().map(b => [b.textContent, b.disabled]), [['Atualizar — liberado às 11:31', true], ['Reler os últimos 90 dias', true]])
})

test('janela fechada: na hora de liberar os botões voltam sozinhos, sem recarregar a página', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2026-12-15T14:00:00.000Z') })
  const t = await montar({ proximaConsultaEmIso: '2026-12-15T14:31:00.000Z', liberadoNoServidor: false })
  await t.act(async () => { mock.timers.tick(30 * 60_000) })
  assert.deepEqual(t.botoes().map(b => b.disabled), [true, true], 'ainda antes da hora')
  await t.act(async () => { mock.timers.tick(60_000) })
  assert.deepEqual(t.botoes().map(b => [b.textContent, b.disabled]), [['Atualizar leitura da SEFAZ', false], ['Reler os últimos 90 dias', false]])
})

// A janela é do servidor: props novas com a janela fechada (outra pessoa leu o CNPJ) travam os botões que estavam liberados.
test('props novas com a janela fechada pelo servidor (outra pessoa leu o CNPJ) travam os botões', async () => {
  const t = await montar({ proximaConsultaEmIso: null, liberadoNoServidor: true })
  assert.deepEqual(t.botoes().map(b => b.disabled), [false, false])
  await t.renderizar({ proximaConsultaEmIso: '2026-12-15T14:31:00.000Z', liberadoNoServidor: false })
  assert.deepEqual(t.botoes().map(b => [b.textContent, b.disabled]), [['Atualizar — liberado às 11:31', true], ['Reler os últimos 90 dias', true]])
})

test('o relógio liberou a janela e chega uma janela nova fechada: os botões travam de novo até a hora nova; props iguais não travam', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2026-12-15T14:00:00.000Z') })
  const antes = { proximaConsultaEmIso: '2026-12-15T14:31:00.000Z', liberadoNoServidor: false }
  const t = await montar(antes)
  await t.act(async () => { mock.timers.tick(32 * 60_000) })
  assert.deepEqual(t.botoes().map(b => b.disabled), [false, false], 'liberou pelo relógio')
  await t.renderizar({ ...antes })
  assert.deepEqual(t.botoes().map(b => b.disabled), [false, false], 'a página mandou as mesmas props: nada a travar')
  await t.renderizar({ proximaConsultaEmIso: '2026-12-15T15:30:00.000Z', liberadoNoServidor: false })
  assert.deepEqual(t.botoes().map(b => [b.textContent, b.disabled]), [['Atualizar — liberado às 12:30', true], ['Reler os últimos 90 dias', true]])
  await t.act(async () => { mock.timers.tick(60 * 60_000) })
  assert.deepEqual(t.botoes().map(b => b.disabled), [false, false], 'liberou de novo, na hora nova')
})

// O 1º render usa só o que o servidor mandou, mesmo com o relógio do navegador já depois da hora: o botão só libera na checagem seguinte (15 s).
test('o 1º render segue o servidor mesmo com o relógio do navegador depois da hora; o relógio libera na checagem seguinte', async () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.parse('2026-12-15T15:00:00.000Z') })
  const t = await montar({ proximaConsultaEmIso: '2026-12-15T14:31:00.000Z', liberadoNoServidor: false })
  assert.deepEqual(t.botoes().map(b => b.disabled), [true, true])
  await t.act(async () => { mock.timers.tick(15_000) })
  assert.deepEqual(t.botoes().map(b => b.disabled), [false, false])
})
