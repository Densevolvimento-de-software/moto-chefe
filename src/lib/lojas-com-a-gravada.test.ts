import test from 'node:test'
import assert from 'node:assert/strict'
import { lojasComAGravada } from './lojas-com-a-gravada'

const LOJAS = [{ id: 'l1', nome: 'Loja Centro' }, { id: 'l2', nome: 'Loja Norte' }]

test('loja gravada que a lista não tem entra na ordem do nome, com o nome do registro', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: 'cd', lojaNome: 'Depósito Central' }), [{ id: 'cd', nome: 'Depósito Central' }, ...LOJAS])
})

test('loja gravada que a lista já tem: a lista volta como está, sem repetir', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: 'l2', lojaNome: 'Loja Norte' }), LOJAS)
})

test('sem registro ou sem loja gravada ("Geral"): a lista volta como está', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, undefined), LOJAS)
  assert.deepEqual(lojasComAGravada(LOJAS, null), LOJAS)
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: null, lojaNome: null }), LOJAS)
})

test('loja gravada sem nome no registro (não é do grupo ativo): a lista volta como está', () => {
  assert.deepEqual(lojasComAGravada(LOJAS, { lojaId: 'de-fora', lojaNome: null }), LOJAS)
})
