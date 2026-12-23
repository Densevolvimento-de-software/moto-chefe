// Rodapé da aba Lançamentos (#1085): total operacional e não operacional separados, sobre as linhas filtradas. As actions, o
// roteador e o aviso são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { montarDom } from '@/test/montar-dom'
import { escolher } from '@/test/eventos-dom'
import type { DespesaRow } from '../types'

const { dom, desmontar: desmontarDom } = montarDom()
after(desmontarDom)
// Largura de desktop: sem diálogo no detalhe.
const janela = dom.window as unknown as { matchMedia?: unknown }
janela.matchMedia = () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })
after(() => { delete janela.matchMedia })

const mocks = [
  mock.module('../actions', { namedExports: {
    excluirDespesaAction: async () => {},
    criarDespesaAction: async () => ({ ok: true, dados: undefined }),
    editarDespesaAction: async () => ({ ok: true, dados: undefined }),
  } }),
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh: () => {} }) } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {} } } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const desmontar of montados.splice(0)) await desmontar() })

const linha = (id: string, categoria: string, valor: string, operacional: boolean, lojaId: string | null): DespesaRow => ({
  id, categoria, valor, operacional, lojaId, lojaNome: lojaId ? 'Loja Centro' : null, beneficiario: null, descricao: null,
  data: '2026-09-10', formaPagamento: 'PIX', banco: 'Banco', usuarioNome: null, origem: 'manual',
})
const LINHAS = [
  linha('1', 'Aluguel', '-70.00', true, 'loja-1'),
  // Lançamento manual digitado sem o sinal: soma à despesa, não abate.
  linha('2', 'Aluguel', '25.00', true, null),
  linha('3', 'Transferencia', '-100.00', false, null),
  linha('4', 'Deposito', '-10.00', false, 'loja-1'),
]

async function montar() {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { DespesasTable } = await import('./despesas-table')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(DespesasTable, {
      despesas: LINHAS, lojas: [{ id: 'loja-1', nome: 'Loja Centro' }], categorias: [], categoriasComBeneficiario: [], beneficiarios: [],
    }))
  })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  return container
}

const totais = (c: Element) => [...c.querySelectorAll('[data-testid="totais-filtrados"] > div')]
  .map(d => `${d.querySelector('dt')?.textContent}: ${d.querySelector('dd')?.textContent?.replace(/\s/g, ' ')}`)
const filtro = (c: Element, nome: 'Categoria' | 'Loja') => c.querySelector<HTMLSelectElement>(`select[aria-label="${nome}"]`)!

test('rodapé: total operacional e, separado, o não operacional, em módulo', async () => {
  const c = await montar()
  assert.deepEqual(totais(c), ['Total operacional: -R$ 95,00', 'Não operacional: -R$ 110,00'])
})

test('rodapé segue o filtro de loja e de categoria; sem linha não operacional, a segunda linha não aparece', async () => {
  const c = await montar()
  await escolher(filtro(c, 'Loja'), 'loja-1')
  assert.deepEqual(totais(c), ['Total operacional: -R$ 70,00', 'Não operacional: -R$ 10,00'])
  await escolher(filtro(c, 'Loja'), '')
  await escolher(filtro(c, 'Categoria'), 'Aluguel')
  assert.deepEqual(totais(c), ['Total operacional: -R$ 95,00'])
  await escolher(filtro(c, 'Categoria'), 'Transferencia')
  assert.deepEqual(totais(c), ['Total operacional: -R$ 0,00', 'Não operacional: -R$ 100,00'])
})
