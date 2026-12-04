import test from 'node:test'
import assert from 'node:assert/strict'
import { temPapel } from './tem-papel'

test('o papel principal conta', () => {
  assert.equal(temPapel({ papel: 'aux_adm' }, 'aux_adm'), true)
})

test('função acumulada conta, e sem ela não conta', () => {
  assert.equal(temPapel({ papel: 'aux_adm', papeisExtras: ['vendedor'] }, 'vendedor'), true)
  assert.equal(temPapel({ papel: 'aux_adm', papeisExtras: null }, 'vendedor'), false)
})
