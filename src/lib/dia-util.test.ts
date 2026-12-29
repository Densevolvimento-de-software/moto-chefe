import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proximoDiaUtilBancario } from './dia-util'

test('dia útil devolve o próprio dia; sábado e domingo vão para a segunda', () => {
  assert.equal(proximoDiaUtilBancario('2026-12-24'), '2026-12-24')
  assert.equal(proximoDiaUtilBancario('2026-11-28'), '2026-11-30')
  assert.equal(proximoDiaUtilBancario('2026-11-29'), '2026-11-30')
})

// Listas copiadas de feriadosbancarios.febraban.org.br (consultadas em 29/12/2026), inclusive os que caem no fim de semana.
const FEBRABAN_2026 = [
  '2026-01-01', '2026-02-16', '2026-02-17', '2026-04-03', '2026-04-21', '2026-05-01', '2026-06-04',
  '2026-09-07', '2026-10-12', '2026-11-02', '2026-11-15', '2026-11-20', '2026-12-25',
]
const FEBRABAN_2027 = [
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-26', '2027-04-21', '2027-05-01', '2027-05-27',
  '2027-09-07', '2027-10-12', '2027-11-02', '2027-11-15', '2027-11-20', '2027-12-25',
]

const diaUtilNoCalendarioCivil = (dia: string) => ![0, 6].includes(new Date(`${dia}T00:00:00Z`).getUTCDay())

/** Os dias de segunda a sexta do ano em que a função manda pagar depois. */
function semBancoNaSemana(ano: number): string[] {
  const doAno = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(ano, 0, 1 + i)).toISOString().slice(0, 10))
  return doAno.filter(dia => diaUtilNoCalendarioCivil(dia) && proximoDiaUtilBancario(dia) !== dia)
}

test('2026 e 2027: de segunda a sexta, só não são úteis os feriados da Febraban e o último dia útil do ano', () => {
  assert.deepEqual(semBancoNaSemana(2026), [...FEBRABAN_2026.filter(diaUtilNoCalendarioCivil), '2026-12-31'])
  assert.deepEqual(semBancoNaSemana(2027), [...FEBRABAN_2027.filter(diaUtilNoCalendarioCivil), '2027-12-31'])
})

test('31/12 no fim de semana: sem banco é a sexta anterior, o último dia útil do ano', () => {
  // 31/12/2028 é domingo e 01/01/2029, feriado.
  assert.equal(proximoDiaUtilBancario('2028-12-29'), '2029-01-02')
  assert.equal(proximoDiaUtilBancario('2028-12-28'), '2028-12-28')
  // 31/12/2033 é sábado.
  assert.equal(proximoDiaUtilBancario('2033-12-30'), '2034-01-02')
})
