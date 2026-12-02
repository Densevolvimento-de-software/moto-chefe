// Prazo do orçamento de peças: 7 dias contados pelo dia de Brasília da última alteração (regra pura, `hoje` por parâmetro).
import test from 'node:test'
import assert from 'node:assert/strict'
import { diasParaSumir, estaVigente, inicioDaVigencia } from './orcamento-pecas-prazo'

const meioDia = new Date('2026-12-02T15:00:00Z') // 12h de Brasília, dia 02

test('no dia da alteração faltam 7 dias; no 7º dia seguinte é "hoje"; no 8º já saiu', () => {
  assert.equal(diasParaSumir(meioDia, '2026-12-02'), 7)
  assert.equal(diasParaSumir(meioDia, '2026-12-08'), 1)
  assert.equal(diasParaSumir(meioDia, '2026-12-09'), 0)
  assert.equal(estaVigente(meioDia, '2026-12-09'), true)
  assert.equal(diasParaSumir(meioDia, '2026-12-10'), -1)
  assert.equal(estaVigente(meioDia, '2026-12-10'), false)
})

test('o dia é o de Brasília, não o de UTC: 22h30 e 23h30 contam no dia que Brasília vê', () => {
  assert.equal(diasParaSumir(new Date('2026-12-03T01:30:00Z'), '2026-12-02'), 7) // 22h30 do dia 02 em Brasília
  assert.equal(diasParaSumir(new Date('2026-12-02T02:30:00Z'), '2026-12-02'), 6) // 23h30 do dia 01 em Brasília
})

test('virada de mês e de ano', () => {
  assert.equal(diasParaSumir(new Date('2026-12-29T15:00:00Z'), '2027-01-05'), 0)
  assert.equal(estaVigente(new Date('2026-12-29T15:00:00Z'), '2027-01-06'), false)
})

test('início da vigência: 00h de Brasília de hoje menos 7 dias; o que é anterior já saiu', () => {
  assert.equal(inicioDaVigencia('2026-12-09').toISOString(), '2026-12-02T03:00:00.000Z')
  const limite = inicioDaVigencia('2026-12-09')
  assert.equal(limite <= new Date('2026-12-02T03:00:00.000Z'), true)
  assert.equal(estaVigente(new Date('2026-12-02T02:59:59Z'), '2026-12-09'), false) // 23h59 do dia 01 em Brasília
})
