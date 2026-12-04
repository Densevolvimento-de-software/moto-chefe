// Filtro de status do Showroom (#941): as opções, a ordem e o valor que vai para a URL não mudam
// com a lista única de status. Filtro de loja (#546): o campo mostra a escolha validada pela página, não o parâmetro cru.
import { act, createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { DEPOIS_DA_ANIMACAO_MS, esperar } from '@/test/dialogo-em-tela'

const LOJA_A = 'loja-da-conta-a'
const LOJA_B = 'loja-da-conta-b'

const { dom, desmontar: desmontarDom } = montarDom()
const urls: string[] = []
let query = new URLSearchParams()
const mocks = [
  mock.module('next/navigation', {
    namedExports: {
      useRouter: () => ({ push: (url: string) => urls.push(url) }),
      usePathname: () => '/estoque',
      useSearchParams: () => query,
    },
  }),
]
after(() => { mocks.forEach(m => m.restore()); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  query = new URLSearchParams()
})

async function montar(props: { lojas?: { id: string; nome: string }[]; lojasEscolhidas?: string[] } = {}) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { EstoqueFiltros } = await import('./filtros')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(EstoqueFiltros, { modelos: [], cores: [], lojas: [], lojasEscolhidas: [], lojaIdDefault: null, chassiInicial: '', ...props }))
  })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const botao = (texto: string) => [...container.querySelectorAll('button')].find(b => b.textContent === texto)
  const clicar = (texto: string) => act(async () => {
    botao(texto)!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  // Opções do menu aberto ao lado do gatilho (mesmo bloco do filtro).
  const opcoesDe = (gatilho: string) =>
    [...botao(gatilho)!.parentElement!.querySelectorAll('button')].slice(1).map(b => b.textContent)
  return { clicar, opcoesDe, botao, container }
}

test('filtro Status: opções Em transporte, Caixa, Montada e Garantia, nessa ordem', async () => {
  const { clicar, opcoesDe } = await montar()
  await clicar('Status')
  assert.deepEqual(opcoesDe('Status'), ['Em transporte', 'Caixa', 'Montada', 'Garantia'])
})

test('escolher Garantia leva status=em_garantia para a URL', async () => {
  urls.length = 0
  const { clicar } = await montar()
  await clicar('Status')
  await clicar('Garantia')
  assert.ok(urls.some(u => new URLSearchParams(u.split('?')[1]).get('status') === 'em_garantia'), urls.join(' | '))
})

test('chip Loja: loja de outra Conta na URL não aparece; sem escolha válida, o campo segue com o nome vazio', async () => {
  query = new URLSearchParams({ loja: LOJA_B })
  const { botao, container } = await montar({ lojas: [{ id: LOJA_A, nome: 'Loja A' }], lojasEscolhidas: [] })
  assert.ok(botao('Loja'), 'o campo Loja mostra o nome vazio, não o id da loja de outra Conta')
  assert.ok(!container.innerHTML.includes(LOJA_B), 'o id da loja de outra Conta não vai para a tela')
})

test('chip Loja: a escolha validada pela página aparece com o nome da loja', async () => {
  query = new URLSearchParams({ loja: LOJA_A })
  const { botao } = await montar({ lojas: [{ id: LOJA_A, nome: 'Loja A' }], lojasEscolhidas: [LOJA_A] })
  assert.ok(botao('Loja A'), 'a loja escolhida aparece com o nome')
})

test('celular: o botão Filtros abre a gaveta com os filtros e o botão Ver motos', async () => {
  const { container } = await montar({ lojas: [{ id: LOJA_A, nome: 'Loja A' }], lojasEscolhidas: [] })
  const achaBotao = (texto: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)
  assert.ok(achaBotao('Filtros'), 'o botão Filtros do celular está na tela')
  assert.equal(achaBotao('Filtros')!.getAttribute('aria-expanded'), 'false', 'fechado: aria-expanded false')
  await act(async () => { achaBotao('Filtros')!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
  assert.equal(achaBotao('Filtros')!.getAttribute('aria-expanded'), 'true', 'aberto: aria-expanded true')
  await act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(document.querySelector('[data-slot="sheet-title"]')?.textContent, 'Filtros')
  const gaveta = document.querySelector('[data-slot="sheet-content"]')!
  const textos = [...gaveta.querySelectorAll('button')].map(b => b.textContent?.trim())
  for (const campo of ['Loja', 'Modelo', 'Cor', 'Status', 'Disponibilidade', 'Em transferência', 'Limpar', 'Ver motos']) {
    assert.ok(textos.includes(campo), `a gaveta tem o campo ou botão ${campo}`)
  }
})
