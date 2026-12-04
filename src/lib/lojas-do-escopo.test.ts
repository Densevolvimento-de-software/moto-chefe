import test from 'node:test'
import assert from 'node:assert/strict'
import { escopoDeLojas } from './lojas-do-escopo'

test('admin_geral e admin_socio veem as lojas do grupo ativo', () => {
  for (const papel of ['admin_geral', 'admin_socio']) {
    assert.deepEqual(escopoDeLojas({ papel, lojaId: null }, ['loja-a', 'loja-b']), ['loja-a', 'loja-b'], papel)
  }
})

test('aux_adm vê só a própria loja', () => {
  assert.deepEqual(escopoDeLojas({ papel: 'aux_adm', lojaId: 'loja-a' }, ['loja-a', 'loja-b']), ['loja-a'])
})

test('vendedor vê só a própria loja, nunca o grupo', () => {
  assert.deepEqual(escopoDeLojas({ papel: 'vendedor', lojaId: 'loja-a' }, ['loja-a', 'loja-b']), ['loja-a'])
})

test('quem não tem loja e não é admin não vê nenhuma', () => {
  assert.deepEqual(escopoDeLojas({ papel: 'aux_adm', lojaId: null }, ['loja-a']), [])
})

test('admin com loja pedida do grupo vê só ela', () => {
  assert.deepEqual(escopoDeLojas({ papel: 'admin_socio', lojaId: null }, ['loja-a', 'loja-b'], 'loja-b'), ['loja-b'])
})

test('admin com loja pedida de fora do grupo vê o grupo inteiro, como em Garantias', () => {
  assert.deepEqual(escopoDeLojas({ papel: 'admin_geral', lojaId: null }, ['loja-a', 'loja-b'], 'loja-x'), ['loja-a', 'loja-b'])
})

test('aux_adm com loja pedida ignora o pedido e vê só a própria loja', () => {
  assert.deepEqual(escopoDeLojas({ papel: 'aux_adm', lojaId: 'loja-a' }, ['loja-a', 'loja-b'], 'loja-b'), ['loja-a'])
})
