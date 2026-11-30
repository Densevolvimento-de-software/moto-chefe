import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codificarCursorDaVendaPeca, lerCursorDaVendaPeca, linhaDaVendaPeca, type LinhaVendaPecaBanco } from './api-leitura-vendas-pecas'

const PERIODO = { de: '2026-01-01', ate: '2026-01-31' }
const ID = '0195f2a4-6c1e-7000-8000-000000000321'
const base64 = (valor: unknown) => Buffer.from(JSON.stringify(valor)).toString('base64url')
const LINHA: LinhaVendaPecaBanco = {
  itemId: ID, dataVenda: new Date('2026-01-15T14:00:00.000Z'), numero: 77,
  lojaId: '0195f2a4-6c1e-7000-8000-0000000000aa', lojaNome: 'Loja Sintética Peças',
  vendedorId: '0195f2a4-6c1e-7000-8000-0000000000bb', vendedorNome: 'Vendedora Sintética',
  peca: 'Peça Sintética', quantidade: 2, valorUnitario: 50, valor: 100, totalCobrado: 130, temBonificacao: false,
}

test('a linha sai só com data, número, loja, vendedor, peça, quantidade, valores e a bonificação da venda', () => {
  const saida = linhaDaVendaPeca(LINHA)
  assert.deepEqual(Object.keys(saida).sort(), ['data', 'loja', 'numero', 'peca', 'quantidade', 'temBonificacao', 'totalCobrado', 'valor', 'valorUnitario', 'vendedor'])
  assert.deepEqual(Object.keys(saida.loja).sort(), ['id', 'nome'])
  assert.deepEqual(saida.vendedor, { id: LINHA.vendedorId, nome: 'Vendedora Sintética' })
  assert.equal(saida.valor, 100)
  assert.equal(saida.totalCobrado, 130)
})

test('data é o dia de Brasília: 23h30 de 31/01 (02h30Z de 01/02) cai em 31/01', () => {
  const saida = linhaDaVendaPeca({ ...LINHA, dataVenda: new Date('2026-02-01T02:30:00.000Z') })
  assert.equal(saida.data, '2026-01-31')
})

test('vendedor nulo sai nulo; nenhum nome nem id aparece', () => {
  const saida = linhaDaVendaPeca({ ...LINHA, vendedorId: null, vendedorNome: null })
  assert.equal(saida.vendedor, null)
})

test('bonificação: a linha mantém o valor do item; a venda leva o total cobrado e temBonificacao', () => {
  const saida = linhaDaVendaPeca({ ...LINHA, valor: 50, valorUnitario: 50, quantidade: 1, totalCobrado: 60, temBonificacao: true })
  assert.equal(saida.valor, 50)
  assert.equal(saida.totalCobrado, 60)
  assert.equal(saida.temBonificacao, true)
})

test('cursor de item volta igual; sem texto é a primeira página', () => {
  assert.deepEqual(lerCursorDaVendaPeca(null, PERIODO), { ok: true, cursor: null })
  const d = '2026-01-15T14:00:00.000Z'
  const texto = codificarCursorDaVendaPeca({ d, n: 77, i: ID })
  assert.deepEqual(lerCursorDaVendaPeca(texto, PERIODO), { ok: true, cursor: { d, n: 77, i: ID } })
})

test('cursor com campo a menos, a mais ou de outro conjunto (de moto) não vale', () => {
  const d = '2026-01-15T14:00:00.000Z'
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d, n: 77 }), PERIODO), { ok: false })
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d, n: 77, i: ID, x: 1 }), PERIODO), { ok: false })
})

test('cursor com número que não é inteiro positivo, id que não é UUID ou data fora do período não vale', () => {
  const d = '2026-01-15T14:00:00.000Z'
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d, n: 0, i: ID }), PERIODO), { ok: false })
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d, n: 1.5, i: ID }), PERIODO), { ok: false })
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d, n: 77, i: 'não-uuid' }), PERIODO), { ok: false })
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d: '2026-02-10T00:00:00.000Z', n: 77, i: ID }), PERIODO), { ok: false })
  assert.deepEqual(lerCursorDaVendaPeca(base64({ d: 'não é data', n: 77, i: ID }), PERIODO), { ok: false })
})
