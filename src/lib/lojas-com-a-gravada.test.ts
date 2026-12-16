import test from 'node:test'
import assert from 'node:assert/strict'
import { lojasComAGravada } from './lojas-com-a-gravada'

const LOJAS = [{ id: 'l1', nome: 'Loja Centro' }, { id: 'l2', nome: 'Loja Norte' }]

test('loja gravada que a lista não tem entra no fim, com o nome do registro', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: 'cd', lojaNome: 'Depósito Central' }), [...LOJAS, { id: 'cd', nome: 'Depósito Central' }])
})

test('loja gravada que a lista já tem: a lista volta como está, sem repetir', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: 'l2', lojaNome: 'Loja Norte' }), LOJAS)
})

test('sem registro ou sem loja gravada ("Geral"): a lista volta como está', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, undefined), LOJAS)
  assert.deepEqual(lojasComAGravada(LOJAS, null), LOJAS)
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: null, lojaNome: null }), LOJAS)
})

test('loja gravada sem nome no registro: entra com um nome genérico, nunca o id', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: 'cd', lojaNome: null }).at(-1), { id: 'cd', nome: 'Loja do lançamento' })
})
