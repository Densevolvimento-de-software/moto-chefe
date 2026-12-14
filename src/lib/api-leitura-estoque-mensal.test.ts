import { test } from 'node:test'
import assert from 'node:assert/strict'
import { closedMonths, toMonthlyStockClosure } from './api-leitura-estoque-mensal'

test('só inclui dezembro depois da virada de Brasília, mesmo quando janeiro já começou em UTC', () => {
  const period = { de: '2026-11', ate: '2027-01' }
  assert.deepEqual(closedMonths(period, new Date('2027-01-01T02:59:59.999Z')), ['2026-11-01'])
  assert.deepEqual(closedMonths(period, new Date('2027-01-01T03:00:00.000Z')), ['2026-11-01', '2026-12-01'])
})

const store = { id: '160e83af-81c2-4f27-b35c-6c114c0999ba', nome: 'Loja Exemplo' }
const scope = { ano: 2026, mes: 11, loja: store }
const base = { year: 2026, month: 11, storeId: store.id, storeName: store.nome }

test('fechamento comprovado vazio responde com zero e lista de modelos vazia', () => {
  assert.deepEqual(toMonthlyStockClosure({ ...base, models: [] }), {
    ...scope, status: 'comprovado', saldo: 0, modelos: [],
  })
})

test('mês sem atestado responde indisponível com saldo e modelos nulos', () => {
  assert.deepEqual(toMonthlyStockClosure({ ...base, models: null }), {
    ...scope, status: 'indisponivel', saldo: null, modelos: null,
  })
})

test('fechamento comprovado soma os saldos e expõe só os campos previstos', () => {
  const models = [
    { modelo: 'MODELO A', saldo: 3, anotacao: 'interno' },
    { modelo: 'MODELO B', saldo: 2, anotacao: 'interno' },
  ]
  const record = { ...base, models, evidencia: 'interno' }
  assert.deepEqual(toMonthlyStockClosure(record), {
    ...scope,
    status: 'comprovado',
    saldo: 5,
    modelos: [{ modelo: 'MODELO A', saldo: 3 }, { modelo: 'MODELO B', saldo: 2 }],
  })
})

test('evidência incoerente deixa só o fechamento afetado indisponível', () => {
  const records = [
    { ...base, models: [{ modelo: 'MODELO A', saldo: 2 }] },
    { ...base, month: 12, models: [{ modelo: 'MODELO B', saldo: -1 }] },
  ]
  assert.deepEqual(records.map(toMonthlyStockClosure), [
    { ...scope, status: 'comprovado', saldo: 2, modelos: [{ modelo: 'MODELO A', saldo: 2 }] },
    { ...scope, mes: 12, status: 'indisponivel', saldo: null, modelos: null },
  ])
})
