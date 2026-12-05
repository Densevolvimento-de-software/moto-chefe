import { test } from 'node:test'
import assert from 'node:assert/strict'
import { indiceDeUnicidade } from './erro-pg'

test('indiceDeUnicidade devolve o índice que o Postgres acusou (23505, embrulhado em cause)', () => {
  assert.equal(indiceDeUnicidade({ cause: { code: '23505', constraint: 'notas_fiscais_saida_uma_viva_idx' } }), 'notas_fiscais_saida_uma_viva_idx')
})

test('indiceDeUnicidade não conta outra violação com nome, nem erro sem cause, nem valor que não é erro', () => {
  assert.equal(indiceDeUnicidade({ cause: { code: '23514', constraint: 'x' } }), undefined, 'check, não unicidade')
  assert.equal(indiceDeUnicidade({ constraint: 'x' }), undefined, 'sem cause')
  assert.equal(indiceDeUnicidade(new Error('sem constraint')), undefined)
  assert.equal(indiceDeUnicidade(null), undefined)
})
