import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classificacaoIbsCbsValida } from './ibscbs'

test('classificação do IBS/CBS: só 6 números valem, com os espaços das pontas ignorados', () => {
  for (const v of ['000001', ' 000001 ', '123456']) assert.equal(classificacaoIbsCbsValida(v), true, `"${v}"`)
  for (const v of ['', '   ', '00001', '0000011', '00000A', '000 001', '00001.', null, undefined]) {
    assert.equal(classificacaoIbsCbsValida(v), false, `"${v}"`)
  }
})
