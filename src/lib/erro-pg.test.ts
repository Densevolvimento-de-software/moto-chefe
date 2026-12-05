import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DrizzleQueryError } from 'drizzle-orm'
import { indiceDeUnicidade, motivoDoErro } from './erro-pg'

test('indiceDeUnicidade devolve o índice que o Postgres acusou (23505, embrulhado em cause)', () => {
  assert.equal(indiceDeUnicidade({ cause: { code: '23505', constraint: 'notas_fiscais_saida_uma_viva_idx' } }), 'notas_fiscais_saida_uma_viva_idx')
})

test('indiceDeUnicidade não conta outra violação com nome, nem erro sem cause, nem valor que não é erro', () => {
  assert.equal(indiceDeUnicidade({ cause: { code: '23514', constraint: 'x' } }), undefined, 'check, não unicidade')
  assert.equal(indiceDeUnicidade({ constraint: 'x' }), undefined, 'sem cause')
  assert.equal(indiceDeUnicidade(new Error('sem constraint')), undefined)
  assert.equal(indiceDeUnicidade(null), undefined)
})

test('motivoDoErro: o Drizzle devolve a causa do Postgres, sem o SQL nem os params', () => {
  assert.equal(motivoDoErro(new DrizzleQueryError('insert into x', [1], new Error('falha do banco'))), 'falha do banco')
  const semCausa = motivoDoErro(new DrizzleQueryError('insert into x', ['segredo'], undefined))
  assert.equal(semCausa, 'erro sem causa do banco')
  assert.equal(semCausa.includes('segredo'), false)
})

test('motivoDoErro: erro comum devolve a própria mensagem, e valor que não é erro devolve o texto', () => {
  assert.equal(motivoDoErro(new Error('recusado')), 'recusado')
  assert.equal(motivoDoErro('texto'), 'texto')
})
