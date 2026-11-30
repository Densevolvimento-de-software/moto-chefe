import { test } from 'node:test'
import assert from 'node:assert/strict'
import { codigoAvaliacaoValido, gerarCodigoAvaliacao, gerarTokenPublico } from './token-publico'

test('código de avaliação tem 22 caracteres base64url e é aceito', () => {
  const c = gerarCodigoAvaliacao()
  assert.equal(c.length, 22)
  assert.equal(codigoAvaliacaoValido(c), true)
})

test('mil códigos de avaliação não se repetem', () => {
  const vistos = new Set(Array.from({ length: 1000 }, () => gerarCodigoAvaliacao()))
  assert.equal(vistos.size, 1000)
})

test('token público padrão tem 32 bytes (43 caracteres base64url)', () => {
  const t = gerarTokenPublico()
  assert.equal(t.length, 43)
  assert.match(t, /^[A-Za-z0-9_-]+$/)
})

test('código de avaliação recusa formato errado', () => {
  for (const ruim of ['abc', 'a'.repeat(21) + ' ', 'a'.repeat(21) + '/', 'a'.repeat(23), ''])
    assert.equal(codigoAvaliacaoValido(ruim), false, ruim)
})
