// Filtros do DRE (#705), medidos no DOM: a loja escolhida vai para a URL, troca de mês e de aba a mantêm,
// "Todas as lojas" tira o parâmetro, e o Imprimir leva a loja quando há uma. Só a navegação é simulada.
import { after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, act } from 'react'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar } = montarDom()

let atual = new URLSearchParams('mes=2026-10&aba=lojas')
const empurrados: string[] = []
const navMock = mock.module('next/navigation', {
  namedExports: {
    useRouter: () => ({ push: (url: string) => empurrados.push(url) }),
    useSearchParams: () => atual,
  },
})
const linkMock = mock.module('next/link', {
  defaultExport: ({ href, children, ...resto }: { href: string; children?: unknown }) =>
    createElement('a', { href, ...resto }, children as never),
})
after(async () => {
  navMock.restore()
  linkMock.restore()
  desmontar()
})

const LOJAS = [
  { id: 'l-centro', nome: 'Centro', ativa: true },
  { id: 'l-oeste', nome: 'Oeste', ativa: false },
]

async function montarFiltros(lojaAtual: string | null, aba: 'lojas' | 'evolucao' = 'lojas') {
  const { DreFiltros } = await import('./dre-filtros')
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(DreFiltros, { mes: '2026-10', aba, lojas: LOJAS, lojaAtual }))
  })
  return { container, desmontarFiltros: () => act(async () => root.unmount()) }
}

// O setter nativo, e não `el.value =`: o React rastreia o valor e ignora a troca feita pela propriedade direta.
const disparar = (el: HTMLElement, valor?: string) => act(async () => {
  if (valor !== undefined) {
    const proto = el instanceof dom.window.HTMLSelectElement ? dom.window.HTMLSelectElement.prototype : dom.window.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, valor)
  }
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
})

test('escolher uma loja leva a loja para a URL, junto com mês e aba', async () => {
  atual = new URLSearchParams('mes=2026-10&aba=evolucao')
  empurrados.length = 0
  const { container, desmontarFiltros } = await montarFiltros(null, 'evolucao')
  try {
    await disparar(container.querySelector('select') as HTMLElement, 'l-centro')
    assert.equal(empurrados.at(-1), '/admin/dre?mes=2026-10&aba=evolucao&loja=l-centro')
  } finally {
    await desmontarFiltros()
  }
})

test('"Todas as lojas" tira o parâmetro loja da URL e deixa mês e aba', async () => {
  atual = new URLSearchParams('mes=2026-10&aba=lojas&loja=l-centro')
  empurrados.length = 0
  const { container, desmontarFiltros } = await montarFiltros('l-centro')
  try {
    await disparar(container.querySelector('select') as HTMLElement, '')
    assert.equal(empurrados.at(-1), '/admin/dre?mes=2026-10&aba=lojas')
  } finally {
    await desmontarFiltros()
  }
})

test('trocar o mês com uma loja escolhida mantém a loja na URL', async () => {
  atual = new URLSearchParams('mes=2026-10&aba=lojas&loja=l-centro')
  empurrados.length = 0
  const { container, desmontarFiltros } = await montarFiltros('l-centro')
  try {
    await disparar(container.querySelector('input[type="month"]') as HTMLElement, '2026-09')
    assert.equal(empurrados.at(-1), '/admin/dre?mes=2026-09&aba=lojas&loja=l-centro')
  } finally {
    await desmontarFiltros()
  }
})

test('o Imprimir leva a loja escolhida, com mês e aba; sem loja, não leva', async () => {
  const comLoja = await montarFiltros('l-oeste', 'evolucao')
  try {
    const link = comLoja.container.querySelector('a') as HTMLAnchorElement
    assert.equal(link.getAttribute('href'), '/dre/imprimir?mes=2026-10&aba=evolucao&loja=l-oeste')
  } finally {
    await comLoja.desmontarFiltros()
  }
  const semLoja = await montarFiltros(null)
  try {
    const link = semLoja.container.querySelector('a') as HTMLAnchorElement
    assert.equal(link.getAttribute('href'), '/dre/imprimir?mes=2026-10&aba=lojas')
  } finally {
    await semLoja.desmontarFiltros()
  }
})

test('a lista de lojas traz "Todas as lojas" primeiro e marca a loja inativa como (inativa)', async () => {
  const { container, desmontarFiltros } = await montarFiltros(null)
  try {
    const opcoes = [...(container.querySelector('select') as HTMLSelectElement).options].map(o => o.textContent)
    assert.deepEqual(opcoes, ['Todas as lojas', 'Centro', 'Oeste (inativa)'])
  } finally {
    await desmontarFiltros()
  }
})
