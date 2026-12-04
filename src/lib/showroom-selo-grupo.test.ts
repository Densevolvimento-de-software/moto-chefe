// Prova só a regra do selo: loja do grupo ativo dá false, loja fora dele dá true. A linha e os botões estão em moto-table.test.tsx.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estaForaDoGrupoAtivo } from './showroom-selo-grupo'

test('selo Outro grupo: moto de loja do grupo ativo não tem; de loja de outro grupo visível tem', () => {
  assert.equal(estaForaDoGrupoAtivo('loja-do-grupo', ['loja-do-grupo', 'outra-loja-do-grupo']), false)
  assert.equal(estaForaDoGrupoAtivo('loja-de-outro-grupo', ['loja-do-grupo', 'outra-loja-do-grupo']), true)
})
