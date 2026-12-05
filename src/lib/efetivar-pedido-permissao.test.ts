import { test } from 'node:test'
import assert from 'node:assert/strict'
import { papelPodeEfetivar, podeEfetivarPedido, pedidosEfetivaveisIds } from './efetivar-pedido-permissao'

const LOJA_A = 'loja-a'
const LOJA_B = 'loja-b'
const vendedorComPermissao = { papel: 'vendedor', emiteNfSaida: true, lojaId: LOJA_A }
const vendedorSemPermissao = { papel: 'vendedor', emiteNfSaida: false, lojaId: LOJA_A }
const auxDaLojaA = { papel: 'aux_adm', emiteNfSaida: false, lojaId: LOJA_A }

test('sócio e admin geral concluem pedido de qualquer loja, sem liberação', () => {
  for (const papel of ['admin_socio', 'admin_geral']) {
    assert.equal(podeEfetivarPedido({ papel, emiteNfSaida: false, lojaId: null }, LOJA_B, false), true)
  }
})

test('aux_adm conclui pedido de qualquer loja que a consulta trouxe, como na dev (a Conta e o grupo limitam)', () => {
  assert.equal(podeEfetivarPedido(auxDaLojaA, LOJA_A, false), true)
  assert.equal(podeEfetivarPedido(auxDaLojaA, LOJA_B, false), true)
})

test('vendedor com a permissão conclui o pedido da própria loja só com a liberação do grupo dela', () => {
  assert.equal(podeEfetivarPedido(vendedorComPermissao, LOJA_A, true), true)
  assert.equal(podeEfetivarPedido(vendedorComPermissao, LOJA_A, false), false)
})

test('vendedor com a permissão não conclui pedido de outra loja, mesmo com a liberação', () => {
  assert.equal(podeEfetivarPedido(vendedorComPermissao, LOJA_B, true), false)
})

test('vendedor sem a permissão não conclui, nem com a liberação', () => {
  assert.equal(podeEfetivarPedido(vendedorSemPermissao, LOJA_A, true), false)
})

test('a permissão só vale para vendedor: mecânico com o campo ligado não conclui', () => {
  assert.equal(podeEfetivarPedido({ papel: 'mecanico', emiteNfSaida: true, lojaId: LOJA_A }, LOJA_A, true), false)
})

test('papelPodeEfetivar: entra quem pode concluir, antes de ler o pedido', () => {
  assert.equal(papelPodeEfetivar(vendedorComPermissao), true)
  assert.equal(papelPodeEfetivar(vendedorSemPermissao), false)
  assert.equal(papelPodeEfetivar(auxDaLojaA), true)
  assert.equal(papelPodeEfetivar({ papel: 'mecanico', emiteNfSaida: true }), false)
})

test('pedidosEfetivaveisIds: só pendente, e para o vendedor só o da própria loja liberada', () => {
  const pedidos = [
    { id: 'pendente-a', lojaId: LOJA_A, status: 'pendente' },
    { id: 'efetivado-a', lojaId: LOJA_A, status: 'efetivado' },
    { id: 'pendente-b', lojaId: LOJA_B, status: 'pendente' },
  ]
  const liberadas = new Set([LOJA_A, LOJA_B])
  assert.deepEqual([...pedidosEfetivaveisIds(vendedorComPermissao, pedidos, liberadas)], ['pendente-a'])
  assert.deepEqual([...pedidosEfetivaveisIds(vendedorComPermissao, pedidos, new Set())], [])
  assert.deepEqual([...pedidosEfetivaveisIds(auxDaLojaA, pedidos, new Set())], ['pendente-a', 'pendente-b'])
})
