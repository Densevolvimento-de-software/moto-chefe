import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DrizzleQueryError } from 'drizzle-orm'
import { motivoDoErro } from './erro-motivo'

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
