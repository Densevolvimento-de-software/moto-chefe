import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agregarRelatorio } from './relatorio-agregar'

const base = { dataVenda: '2026-11-10T12:00:00.000Z', cliente: 'Maria', comentario: null }
const n = (v: number, pior?: number) => Array.from({ length: 10 }, (_, i) => (i === pior ? 1 : v))
const linhas = [
  { ...base, vendaId: 'v1', numero: 1, vendedorId: 'joao', vendedor: 'João', lojaId: 'l1', loja: 'Centro', link: true, notas: n(5, 4), comentario: 'ótimo' },
  { ...base, vendaId: 'v2', numero: 2, vendedorId: 'joao', vendedor: 'João', lojaId: 'l1', loja: 'Centro', link: true, notas: n(4) },
  { ...base, vendaId: 'v3', numero: 3, vendedorId: 'joao', vendedor: 'João', lojaId: 'l1', loja: 'Centro', link: false, notas: null },
  { ...base, vendaId: 'v4', numero: 4, vendedorId: 'ana', vendedor: 'Ana', lojaId: 'l2', loja: 'Sul', link: true, notas: null },
  { ...base, vendaId: 'v5', numero: 5, vendedorId: 'ana', vendedor: 'Ana', lojaId: 'l2', loja: 'Sul', link: true, notas: n(3) },
]

test('resumo conta vendas, links gerados e respondidas', () => {
  assert.deepEqual(agregarRelatorio(linhas, 'gestor').resumo, { vendas: 5, linksGerados: 4, respondidas: 3 })
})

test('por vendedor: vendas, sem link, avaliações, média e pior item', () => {
  const [ana, joao] = agregarRelatorio(linhas, 'gestor').porVendedor
  assert.deepEqual(joao, { id: 'joao', nome: 'João', vendas: 3, semLink: 1, avaliacoes: 2, media: (4.6 + 4) / 2, piorItem: { indice: 4, media: 2.5 } })
  assert.deepEqual(ana, { id: 'ana', nome: 'Ana', vendas: 2, semLink: 0, avaliacoes: 1, media: 3, piorItem: { indice: 0, media: 3 } })
})

test('vendedor sem nenhuma resposta tem média e pior item nulos', () => {
  const r = agregarRelatorio([linhas[2]], 'gestor')
  assert.deepEqual(r.porVendedor[0], { id: 'joao', nome: 'João', vendas: 1, semLink: 1, avaliacoes: 0, media: null, piorItem: null })
  assert.deepEqual(r.porItem, Array(10).fill(null))
})

test('por loja agrupa as vendas da loja', () => {
  const [centro, sul] = agregarRelatorio(linhas, 'gestor').porLoja
  assert.equal(centro.nome, 'Centro')
  assert.equal(centro.avaliacoes, 2)
  assert.equal(sul.vendas, 2)
})

test('média de cada item sobre todas as respostas', () => {
  const r = agregarRelatorio(linhas, 'gestor')
  assert.equal(r.porItem[0], (5 + 4 + 3) / 3)
  assert.equal(r.porItem[4], (1 + 4 + 3) / 3)
})

test('lista de vendas sem link e de respostas', () => {
  const r = agregarRelatorio(linhas, 'gestor')
  assert.deepEqual(r.semLink.map(s => s.vendaId), ['v3'])
  assert.deepEqual(r.respostas.map(s => s.vendaId), ['v1', 'v2', 'v5'])
  assert.equal(r.respostas[0].comentario, 'ótimo')
  assert.equal(r.respostas[0].cliente, 'Maria')
})

test('quem vê o relatório e vendeu: as linhas dele saem sem cliente, venda e data', () => {
  const r = agregarRelatorio(linhas, 'joao')
  const minhas = [...r.respostas, ...r.semLink].filter(s => s.vendedor === 'João')
  assert.equal(minhas.length, 3)
  for (const s of minhas) assert.deepEqual([s.vendaId, s.numero, s.dataVenda, s.cliente], [null, null, null, null])
  assert.equal(r.respostas.find(s => s.vendedor === 'Ana')?.cliente, 'Maria')
  assert.equal(r.porVendedor.find(v => v.id === 'joao')?.avaliacoes, 2)
})

test('as linhas de quem vê e vendeu não ficam no meio da lista numerada: vão para o fim, pela nota', () => {
  const r = agregarRelatorio(linhas, 'joao')
  assert.deepEqual(r.respostas.map(s => [s.vendedor, s.media]), [['Ana', 3], ['João', 4], ['João', 4.6]])
  const comAna = [...linhas, { ...linhas[2], vendaId: 'v6', numero: 6, vendedorId: 'ana', vendedor: 'Ana' }]
  assert.deepEqual(agregarRelatorio(comAna, 'joao').semLink.map(s => [s.vendedor, s.numero]), [['Ana', 6], ['João', null]])
})
