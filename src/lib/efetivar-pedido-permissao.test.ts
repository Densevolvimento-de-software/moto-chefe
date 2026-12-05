import { test } from 'node:test'
import assert from 'node:assert/strict'
import { podeEntrarNaConclusao, podeEfetivarPedido, pedidosEfetivaveisIds } from './efetivar-pedido-permissao'

const LOJA_A = 'loja-a'
const LOJA_B = 'loja-b'
const vendedorComPermissao = { papel: 'vendedor', emiteNfSaida: true, lojaId: LOJA_A }
const vendedorSemPermissao = { papel: 'vendedor', emiteNfSaida: false, lojaId: LOJA_A }
const auxDaLojaA = { papel: 'aux_adm', emiteNfSaida: false, lojaId: LOJA_A }
const SO_LOJA_A = new Set([LOJA_A])
const NENHUMA = new Set<string>()

test('sócio e admin geral concluem pedido de qualquer loja, sem liberação', () => {
  for (const papel of ['admin_socio', 'admin_geral']) {
    assert.equal(podeEfetivarPedido({ papel, emiteNfSaida: false, lojaId: null }, LOJA_B, NENHUMA), true)
  }
})

test('aux_adm conclui pedido de qualquer loja que a consulta trouxe, como na dev (a Conta e o grupo limitam)', () => {
  assert.equal(podeEfetivarPedido(auxDaLojaA, LOJA_A, NENHUMA), true)
  assert.equal(podeEfetivarPedido(auxDaLojaA, LOJA_B, NENHUMA), true)
})

test('vendedor com a permissão conclui o pedido da própria loja só com a liberação do grupo dela', () => {
  assert.equal(podeEfetivarPedido(vendedorComPermissao, LOJA_A, SO_LOJA_A), true)
  assert.equal(podeEfetivarPedido(vendedorComPermissao, LOJA_A, NENHUMA), false)
})

test('vendedor com a permissão não conclui pedido de outra loja, mesmo com a liberação', () => {
  assert.equal(podeEfetivarPedido(vendedorComPermissao, LOJA_B, new Set([LOJA_B])), false)
})

test('vendedor sem a permissão não conclui, nem com a liberação', () => {
  assert.equal(podeEfetivarPedido(vendedorSemPermissao, LOJA_A, SO_LOJA_A), false)
})

test('a permissão só vale para vendedor: mecânico com o campo ligado não conclui', () => {
  assert.equal(podeEfetivarPedido({ papel: 'mecanico', emiteNfSaida: true, lojaId: LOJA_A }, LOJA_A, SO_LOJA_A), false)
})

test('podeEntrarNaConclusao: entra quem opera a venda, ou vendedor com a permissão, antes de ler o pedido', () => {
  assert.equal(podeEntrarNaConclusao(vendedorComPermissao), true)
  assert.equal(podeEntrarNaConclusao(vendedorSemPermissao), false)
  assert.equal(podeEntrarNaConclusao(auxDaLojaA), true)
  assert.equal(podeEntrarNaConclusao({ papel: 'mecanico', emiteNfSaida: true }), false)
})

test('pedidosEfetivaveisIds: só pendente, e para o vendedor só o da própria loja liberada', () => {
  const pedidos = [
    { id: 'pendente-a', lojaId: LOJA_A, status: 'pendente' },
    { id: 'efetivado-a', lojaId: LOJA_A, status: 'efetivado' },
    { id: 'pendente-b', lojaId: LOJA_B, status: 'pendente' },
  ]
  assert.deepEqual([...pedidosEfetivaveisIds(vendedorComPermissao, pedidos, new Set([LOJA_A, LOJA_B]))], ['pendente-a'])
  assert.deepEqual([...pedidosEfetivaveisIds(vendedorComPermissao, pedidos, NENHUMA)], [])
  assert.deepEqual([...pedidosEfetivaveisIds(auxDaLojaA, pedidos, NENHUMA)], ['pendente-a', 'pendente-b'])
})
