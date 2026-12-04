// O selo "Outro grupo" vale para a moto de loja fora do grupo ativo; não muda o que a linha pode fazer (#459).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estaForaDoGrupoAtivo } from './showroom-acoes'

test('selo Outro grupo: moto de loja do grupo ativo não tem; de loja de outro grupo visível tem', () => {
  assert.equal(estaForaDoGrupoAtivo('loja-do-grupo', ['loja-do-grupo', 'outra-loja-do-grupo']), false)
  assert.equal(estaForaDoGrupoAtivo('loja-de-outro-grupo', ['loja-do-grupo', 'outra-loja-do-grupo']), true)
})
