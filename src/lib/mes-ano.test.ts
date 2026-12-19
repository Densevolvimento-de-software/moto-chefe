import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diferencaEmMeses, somarMeses } from './mes-ano'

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

test('diferencaEmMeses conta os meses entre dois meses, atravessando o ano', () => {
  assert.equal(diferencaEmMeses('2026-12', '2027-12'), 12)
  assert.equal(diferencaEmMeses('2027-01', '2027-12'), 11)
  assert.equal(diferencaEmMeses('2027-12', '2027-12'), 0)
})

test('diferencaEmMeses é negativa quando o fim vem antes do começo', () => {
  assert.equal(diferencaEmMeses('2028-01', '2027-12'), -1)
})

test('diferencaEmMeses lê só o mês de uma data: o dia não muda o resultado', () => {
  assert.equal(diferencaEmMeses('2026-12-31', '2027-01-01'), 1)
})
