// A linha da moto de outra loja de grupo visível só tem "Ver moto" (#474): a ação usa usuários e catálogo do grupo ativo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { podeAgirNaMoto } from './showroom-acoes'

test('moto de loja do grupo ativo pode ter ações; moto de loja de outro grupo visível só tem Ver moto', () => {
  assert.equal(podeAgirNaMoto('loja-do-grupo', ['loja-do-grupo', 'outra-loja-do-grupo']), true)
  assert.equal(podeAgirNaMoto('loja-de-outro-grupo', ['loja-do-grupo', 'outra-loja-do-grupo']), false)
})
