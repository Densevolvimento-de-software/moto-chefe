// Seletor de empresa (#981): trocar de grupo recarrega a mesma tela sem a query string, que guarda
// ids de loja e de mecânico do grupo anterior. A action do servidor (cookie, banco) e o toast são
// a fronteira de fora; o resto roda de verdade. O JSDOM não navega: ele avisa "Not implemented:
// navigation to another Document", e é esse aviso, com a URL do momento, que o teste observa.
import { createElement } from 'react'
import test, { after, afterEach, beforeEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'
import type { BlocoDoSeletor } from '@/lib/blocos-seletor'

const { dom, desmontar: desmontarDom } = montarDom()

// O JSDOM tem localStorage, mas o montarDom não o instala no global e o Node não o entrega sem arquivo.
const armazenamentoAntes = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { value: dom.window.localStorage, configurable: true, writable: true })
after(() => {
  if (armazenamentoAntes) Object.defineProperty(globalThis, 'localStorage', armazenamentoAntes)
  else delete (globalThis as Record<string, unknown>).localStorage
  desmontarDom()
})

const navegacoes: string[] = []
dom.virtualConsole.removeAllListeners('jsdomError')
dom.virtualConsole.on('jsdomError', (e: Error) => {
  if (e.message.includes('navigation to another Document')) navegacoes.push(window.location.href)
  else console.error(e)
})

const trocarGrupo = mock.fn(async (_grupoId: string): Promise<void> => {})
mock.module('./group-selector-actions', { namedExports: { trocarGrupoAtivoAction: (id: string) => trocarGrupo(id) } })
const erros: string[] = []
mock.module('sonner', { namedExports: { toast: { error: (m: string) => { erros.push(m) }, success: () => {} } } })

const grupo = (id: string, nome: string) => ({
  id, nome, cor: null, contaId: 'conta-1', contaNome: 'Conta Teste', cidade: null, cnpj: null, sigla: null,
  lojas: [] as string[], mostrarConta: false,
})
const BLOCOS: BlocoDoSeletor[] = [{ titulo: null, grupos: [grupo('g-alfa', 'Grupo Alfa'), grupo('g-beta', 'Grupo Beta')] }]

const TELA_COM_FILTROS = '/ordens-servico?loja=11111111-1111-1111-1111-111111111111&mecanico=22222222-2222-2222-2222-222222222222#x'
const URL_COM_FILTROS = `http://localhost${TELA_COM_FILTROS}`
const URL_SEM_FILTROS = 'http://localhost/ordens-servico'

const janela = dom.window as unknown as { matchMedia?: unknown }
const montados: (() => Promise<void>)[] = []
beforeEach(() => { window.history.replaceState(null, '', TELA_COM_FILTROS) })
afterEach(async () => {
  trocarGrupo.mock.resetCalls()
  navegacoes.length = 0
  erros.length = 0
  delete janela.matchMedia
  window.localStorage.clear()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const esperar = (ms: number) => new Promise(r => setTimeout(r, ms))
const botao = (rotulo: string) => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === rotulo)
const opcao = (nome: string) => [...document.querySelectorAll('[role="option"]')].find(o => (o.textContent ?? '').includes(nome))

async function montar() {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { GroupSwitcher } = await import('./group-switcher')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(GroupSwitcher, { blocos: BLOCOS, ativoId: 'g-alfa' })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  // Dá tempo da action (mock) resolver e do que vem depois dela rodar.
  const assentar = () => act(() => esperar(50))
  const abrir = async () => { await clicar(botao('Trocar')); await assentar() }
  const teclar = async (alvo: EventTarget, init: KeyboardEventInit) => {
    await act(async () => { alvo.dispatchEvent(new window.KeyboardEvent('keydown', { bubbles: true, ...init })) })
    await assentar()
  }
  return { assentar, abrir, teclar }
}

test('clicar em outro grupo recarrega a mesma tela, sem a query string nem o hash', async () => {
  const { abrir, assentar } = await montar()
  await abrir()
  await clicar(opcao('Grupo Beta'))
  await assentar()
  assert.deepEqual(trocarGrupo.mock.calls.map(c => c.arguments), [['g-beta']])
  assert.equal(window.location.href, URL_SEM_FILTROS)
  assert.deepEqual(navegacoes, [URL_SEM_FILTROS], 'uma navegação de documento inteiro, já com a URL limpa')
})

test('Alt 2 troca para o segundo grupo e recarrega a tela sem a query string', async () => {
  janela.matchMedia = () => ({ matches: true })
  const { teclar } = await montar()
  await teclar(window, { code: 'Digit2', altKey: true })
  assert.deepEqual(trocarGrupo.mock.calls.map(c => c.arguments), [['g-beta']])
  assert.equal(window.location.href, URL_SEM_FILTROS)
  assert.deepEqual(navegacoes, [URL_SEM_FILTROS])
})

test('Enter na busca troca para o grupo achado e recarrega a tela sem a query string', async () => {
  const { abrir, teclar, assentar } = await montar()
  await abrir()
  const busca = document.querySelector<HTMLInputElement>('input[aria-label="Buscar empresa"]')!
  await digitar(busca, 'beta')
  await assentar()
  await teclar(busca, { key: 'Enter' })
  assert.deepEqual(trocarGrupo.mock.calls.map(c => c.arguments), [['g-beta']])
  assert.equal(window.location.href, URL_SEM_FILTROS)
  assert.deepEqual(navegacoes, [URL_SEM_FILTROS])
})

test('action que recusa: a URL com os filtros continua, nada recarrega e o toast mostra a frase', async () => {
  trocarGrupo.mock.mockImplementationOnce(async () => { throw new Error('Você não tem acesso a este grupo') })
  const { abrir, assentar } = await montar()
  await abrir()
  await clicar(opcao('Grupo Beta'))
  await assentar()
  assert.equal(trocarGrupo.mock.callCount(), 1)
  assert.equal(window.location.href, URL_COM_FILTROS)
  assert.deepEqual(navegacoes, [])
  assert.deepEqual(erros, ['Você não tem acesso a este grupo'])
})

test('clicar no grupo que já está ativo só fecha o seletor: sem action, sem recarga, URL intacta', async () => {
  const { abrir, assentar } = await montar()
  await abrir()
  await clicar(opcao('Grupo Alfa'))
  await assentar()
  assert.equal(trocarGrupo.mock.callCount(), 0)
  assert.equal(window.location.href, URL_COM_FILTROS)
  assert.deepEqual(navegacoes, [])
  assert.equal(opcao('Grupo Alfa'), undefined, 'o seletor fechou')
})
