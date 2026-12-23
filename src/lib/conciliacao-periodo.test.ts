import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inicioDaConciliacao } from './conciliacao-periodo'

const de = (doGrupo: string | null) => {
  const { dia, instante } = inicioDaConciliacao(doGrupo)
  return [dia, instante.toISOString()]
}
const GERAL = ['2026-08-01', '2026-08-01T03:00:00.000Z']

test('grupo sem data começa na data geral', () => {
  assert.deepEqual(de(null), GERAL)
})

test('data do grupo anterior (ou igual) à geral não reabre o histórico', () => {
  assert.deepEqual(de('2026-07-31'), GERAL)
  assert.deepEqual(de('2025-12-01'), GERAL)
  assert.deepEqual(de('2026-08-01'), GERAL)
})

test('data do grupo posterior vale, desde 00:00 de Brasília', () => {
  assert.deepEqual(de('2026-11-01'), ['2026-11-01', '2026-11-01T03:00:00.000Z'])
})

test('virada do dia em Brasília: 23:59 da véspera fica fora, mesmo já sendo o dia de início em UTC', () => {
  const { instante } = inicioDaConciliacao('2026-11-01')
  assert.equal(new Date('2026-10-31T23:59:59.999-03:00') < instante, true)
  assert.equal(new Date('2026-11-01T00:00:00.000-03:00') >= instante, true)
})
