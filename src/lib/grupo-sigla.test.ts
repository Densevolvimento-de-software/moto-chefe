import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizarSigla } from './grupo-sigla'

test('sigla: aparada e em maiúsculas; vazia, só espaço ou ausente vira null', () => {
  assert.equal(normalizarSigla('  bh  '), 'BH')
  assert.equal(normalizarSigla('Sm'), 'SM')
  assert.equal(normalizarSigla(''), null)
  assert.equal(normalizarSigla('   '), null)
  assert.equal(normalizarSigla(undefined), null)
  assert.equal(normalizarSigla(null), null)
})
