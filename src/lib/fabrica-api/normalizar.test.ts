import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cancelado, chegou, docDeGarantia, docDePedido, itensDeGarantia, itensDePedido, statusChaveado } from './normalizar'
import {
  garantiaDetalhe47391, garantiaDetalhe50315, garantiaResumo47391, garantiaResumo50315,
  pedidoDetalhe34059, pedidoDetalhe36798, pedidoResumo34059, pedidoResumo36798,
} from './exemplos-api.test-data'

describe('status da fábrica', () => {
  it('chegou: retirado ou entregue, sem depender de caixa ou espaço', () => {
    assert.equal(chegou('Entregue'), true)
    assert.equal(chegou('RETIRADO'), true)
    assert.equal(chegou(' entregue '), true)
    assert.equal(chegou('Aguardando coleta'), false)
  })
  it('cancelado: as duas flexões', () => {
    assert.equal(cancelado('CANCELADA'), true)
    assert.equal(cancelado('Cancelado'), true)
    assert.equal(cancelado('Entregue'), false)
  })
  it('statusChaveado tira acento, caixa e espaço repetido', () => {
    assert.equal(statusChaveado('EM SEPARAÇÃO'), 'em separacao')
    assert.equal(statusChaveado('Aguardando  Reposição'), 'aguardando reposicao')
  })
  it('acento quebrado da API não derruba', () => {
    const s = 'Aguardando Reposi\uFFFD\uFFFDo'
    const r = statusChaveado(s)
    assert.equal(typeof r, 'string')
    assert.equal(r, r.toLowerCase())
    assert.equal(chegou(s), false)
    assert.equal(cancelado(s), false)
  })
})

describe('documentos', () => {
  it('pedido 34059', () => {
    assert.deepEqual(docDePedido(pedidoResumo34059), {
      tipo: 'compra', numero: 34059, status: 'Entregue', statusPagamento: 'PAGO', tipoEntrega: 'correios',
      codigoRastreio: 'AE153175094BR', valorTotal: 280.2, criadoNaFabrica: '2026-11-11 15:13:39',
    })
  })
  it('pedido 36798 sem rastreio', () => {
    const d = docDePedido(pedidoResumo36798)
    assert.equal(d.codigoRastreio, null)
    assert.equal(d.valorTotal, 120)
  })
  it('garantia não tem pagamento nem valor', () => {
    const d = docDeGarantia(garantiaResumo47391)
    assert.equal(d.tipo, 'garantia')
    assert.equal(d.numero, 47391)
    assert.equal(d.statusPagamento, null)
    assert.equal(d.valorTotal, null)
    assert.equal(docDeGarantia(garantiaResumo50315).status, 'EM SEPARAÇÃO')
  })
})

describe('itens', () => {
  it('garantia 47391: sem preço, posição pelo índice, chassi e nota', () => {
    const itens = itensDeGarantia(garantiaDetalhe47391)
    assert.equal(itens.length, 2)
    assert.deepEqual(itens.map(i => i.posicao), [0, 1])
    assert.deepEqual(itens.map(i => i.precoUnitario), [null, null])
    assert.deepEqual(itens.map(i => i.chassi), ['TESTECHASSI000001', 'TESTECHASSI000002'])
    assert.deepEqual(itens.map(i => i.notaFiscal), ['000001', '000002'])
    assert.equal(itens[1].descricao, null)
    assert.equal(itensDeGarantia(garantiaDetalhe50315)[0].chassi, 'TESTECHASSI000003')
  })
  it('pedido: preço presente, chassi e nota nulos', () => {
    const [i] = itensDePedido(pedidoDetalhe34059)
    assert.deepEqual(i, {
      posicao: 0, produtoId: 4104, produtoNome: 'PAINEL', quantidade: 1, precoUnitario: 192,
      status: 'Separado', chassi: null, notaFiscal: null, descricao: null,
    })
    assert.equal(itensDePedido(pedidoDetalhe36798)[0].status, null)
  })
})
