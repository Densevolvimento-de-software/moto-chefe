import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cabeNoIntegerDoBanco } from './numero-inteiro-banco'

describe('cabeNoIntegerDoBanco', () => {
  test('aceita até 2147483647, o maior integer do Postgres', () => {
    assert.equal(cabeNoIntegerDoBanco(2147483647), true)
    assert.equal(cabeNoIntegerDoBanco(2147483648), false)
  })

  test('recusa o que não é inteiro seguro', () => {
    assert.equal(cabeNoIntegerDoBanco(1.5), false)
    assert.equal(cabeNoIntegerDoBanco(Number.NaN), false)
    assert.equal(cabeNoIntegerDoBanco(Number.POSITIVE_INFINITY), false)
  })
})
