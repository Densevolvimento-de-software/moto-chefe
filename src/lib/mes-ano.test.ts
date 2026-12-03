import { test } from 'node:test'
import assert from 'node:assert/strict'
import { somarMeses } from './mes-ano'

test('somarMeses soma um mês dentro do mesmo ano', () => {
  assert.equal(somarMeses('2026-03', 1), '2026-04')
})

test('somarMeses de dezembro cai em janeiro do ano seguinte', () => {
  assert.equal(somarMeses('2026-12', 1), '2027-01')
})

test('somarMeses com delta negativo volta ao ano anterior', () => {
  assert.equal(somarMeses('2026-01', -1), '2025-12')
})

test('somarMeses lê só o mês de uma data: o dia não muda o resultado', () => {
  assert.equal(somarMeses('2026-01-31', 1), '2026-02')
})
