import test from 'node:test'
import assert from 'node:assert/strict'
import { lojaIdsDoEscopo } from './escopo-lojas'

test('admin_geral e admin_socio veem as lojas do grupo ativo', () => {
  for (const papel of ['admin_geral', 'admin_socio']) {
    assert.deepEqual(lojaIdsDoEscopo({ papel, lojaId: null }, ['loja-a', 'loja-b']), ['loja-a', 'loja-b'], papel)
  }
})

test('aux_adm vê só a própria loja', () => {
  assert.deepEqual(lojaIdsDoEscopo({ papel: 'aux_adm', lojaId: 'loja-a' }, ['loja-a', 'loja-b']), ['loja-a'])
})

test('vendedor vê só a própria loja, nunca o grupo', () => {
  assert.deepEqual(lojaIdsDoEscopo({ papel: 'vendedor', lojaId: 'loja-a' }, ['loja-a', 'loja-b']), ['loja-a'])
})

test('quem não tem loja e não é admin não vê nenhuma', () => {
  assert.deepEqual(lojaIdsDoEscopo({ papel: 'aux_adm', lojaId: null }, ['loja-a']), [])
})
