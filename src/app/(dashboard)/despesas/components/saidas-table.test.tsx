// Detalhe da saída do banco (#761): a observação é texto livre do operador e pode ser uma chave PIX colada, sem espaço.
// O JSDOM não calcula layout, então o teste prova as classes que deixam o texto quebrar dentro do painel (e o
// rótulo não encolher); que a rolagem horizontal some de fato, só o navegador mostra. As actions são a fronteira de fora.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import type { SaidaRow } from './saidas-table'

const { dom, desmontar: desmontarDom } = montarDom()
after(desmontarDom)
// Largura de desktop: o detalhe abre no painel lateral, sem diálogo.
const janela = dom.window as unknown as { matchMedia?: unknown }
janela.matchMedia = () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })
after(() => { delete janela.matchMedia })

const mocks = [
  mock.module('../actions', { namedExports: {
    lancarDespesaOpenFinanceAction: async () => ({ ok: true, dados: undefined }),
    editarCategorizacaoOpenFinanceAction: async () => ({ ok: true, dados: undefined }),
    cancelarCategorizacaoOpenFinanceAction: async () => {},
  } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {} } } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const desmontar of montados.splice(0)) await desmontar() })

const PIX_COLADO = '00020126580014br.gov.bcb.pix0136123e4567-e89b-12d3-a456-426614174000' + 'x'.repeat(430)
const SAIDA: SaidaRow = {
  id: 's-1', data: '2026-12-10T12:00:00.000Z', banco: 'Sicoob Empresas', favorecidoNome: 'Fornecedor', descricao: 'PIX enviado',
  valor: '150.00', despesaId: null, categoria: null, beneficiario: null, lojaId: null, lojaNome: null, lancadoPorNome: null, lancadoEm: null,
  observacao: PIX_COLADO,
}

async function abrirDetalhe() {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { SaidasTable } = await import('./saidas-table')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(SaidasTable, { saidas: [SAIDA], lojas: [], categorias: [], categoriasComBeneficiario: [], beneficiarios: [], podeCategorizar: false }))
  })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  await clicar(container.querySelector('li button'))
  return container
}

test('detalhe da saída: o valor de cada campo quebra dentro do painel e o rótulo não encolhe', async () => {
  await abrirDetalhe()
  const pares = [...document.querySelectorAll('aside dl > div')]
  assert.deepEqual(pares.map(p => p.querySelector('dt')?.textContent), ['Favorecido', 'Descrição', 'Observação', 'Banco', 'Data'])
  for (const par of pares) {
    const rotulo = par.querySelector('dt')!
    const valor = par.querySelector('dd')!
    assert.ok(valor.classList.contains('min-w-0') && valor.classList.contains('wrap-anywhere'), `${rotulo.textContent}: valor sem quebra`)
    assert.ok(rotulo.classList.contains('shrink-0'), `${rotulo.textContent}: rótulo pode encolher`)
  }
  assert.equal(pares[2].querySelector('dd')?.textContent, PIX_COLADO)
})
