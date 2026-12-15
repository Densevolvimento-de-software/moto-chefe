// Filtros de Notas Recebidas (#629): o seletor "CNPJ que recebeu a nota" só existe com 2 ou mais CNPJs no grupo, leva o id do CNPJ
// para a URL (junto do resto do recorte) e "Todos os CNPJs" o tira. O roteador e a URL são a fronteira de fora.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar: desmontarDom } = montarDom()
const urls: string[] = []
let enderecoAtual = ''
const mocks = [
  mock.module('next/navigation', {
    namedExports: {
      useRouter: () => ({ push: (url: string) => urls.push(url) }),
      usePathname: () => '/radar-fiscal',
      useSearchParams: () => new URLSearchParams(enderecoAtual),
    },
  }),
]
after(() => { mocks.forEach(m => m.restore()); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  urls.length = 0
  enderecoAtual = ''
  for (const desmontar of montados.splice(0)) await desmontar()
})

const CNPJS = [
  { id: 'id-a', cnpj: '11222333000181', razaoSocial: 'Horizonte Veículos Ltda.', ativo: true },
  { id: 'id-b', cnpj: '45997418000153', razaoSocial: null, ativo: false },
]

async function montar(props: { cnpjs?: typeof CNPJS; cnpjInicial?: string } = {}) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { RadarFiltros } = await import('./radar-filtros')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(RadarFiltros, { deInicial: '', ateInicial: '', emitenteInicial: '', buscaInicial: '', ...props }))
  })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const seletor = () => container.querySelector<HTMLSelectElement>('select[aria-label="CNPJ que recebeu a nota"]')
  const seletorNaTela = () => {
    const s = seletor()
    assert.ok(s, 'o seletor de CNPJ não está na tela')
    return s
  }
  const escolher = (valor: string) => act(async () => {
    const s = seletorNaTela()
    s.value = valor
    s.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  return { container, seletor, seletorNaTela, escolher }
}

test('1 CNPJ no grupo: o filtro não tem o seletor de CNPJ', async () => {
  const { seletor, container } = await montar({ cnpjs: [CNPJS[0]] })
  assert.equal(seletor(), null)
  assert.doesNotMatch(container.textContent ?? '', /Todos os CNPJs/)
})

test('2 ou mais CNPJs: o seletor lista "Todos os CNPJs" e um CNPJ por opção, com o id como valor e "(inativo)" no que está inativo', async () => {
  const { seletorNaTela } = await montar({ cnpjs: CNPJS })
  const opcoes = [...seletorNaTela().options].map(o => [o.value, o.textContent])
  assert.deepEqual(opcoes, [
    ['', 'Todos os CNPJs'],
    ['id-a', 'Horizonte Veículos Ltda. · 11.222.333/0001-81'],
    ['id-b', '45.997.418/0001-53 (inativo)'],
  ])
})

test('o CNPJ da URL vem selecionado; sem ele, "Todos os CNPJs"', async () => {
  const comCnpj = await montar({ cnpjs: CNPJS, cnpjInicial: 'id-b' })
  assert.equal(comCnpj.seletorNaTela().value, 'id-b')
  await montados.pop()!()
  const sem = await montar({ cnpjs: CNPJS })
  assert.equal(sem.seletorNaTela().value, '')
})

test('escolher um CNPJ leva cnpj=<id> para a URL e mantém o resto do recorte; "Todos os CNPJs" tira só o cnpj', async () => {
  enderecoAtual = 'de=2026-12-01&ate=2026-12-15&pendentes=1'
  const { escolher } = await montar({ cnpjs: CNPJS })
  await escolher('id-a')
  assert.equal(new URL(urls.at(-1)!, 'http://x').pathname, '/radar-fiscal')
  assert.deepEqual([...new URL(urls.at(-1)!, 'http://x').searchParams], [['de', '2026-12-01'], ['ate', '2026-12-15'], ['pendentes', '1'], ['cnpj', 'id-a']])
  // A página voltou com o CNPJ na URL: "Todos os CNPJs" tira só ele.
  await montados.pop()!()
  enderecoAtual = 'de=2026-12-01&cnpj=id-a'
  const semCnpj = await montar({ cnpjs: CNPJS, cnpjInicial: 'id-a' })
  await semCnpj.escolher('')
  assert.deepEqual([...new URL(urls.at(-1)!, 'http://x').searchParams], [['de', '2026-12-01']])
})
