import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmedEntryDate, type TenureEvent } from './api-leitura-entradas-estoque'

const arrival = (timestamp: string, overrides: Partial<TenureEvent> = {}): TenureEvent => ({
  tipo: 'entrada', lojaOrigemId: null, lojaDestinoId: 'A', statusAnterior: null, statusNovo: 'caixa',
  referenciaId: null, acceptedAt: null, storeRevision: 0, timestamp, ...overrides,
})

test('usa o dia de Brasília de uma entrada recebida em caixa', () => {
  assert.equal(confirmedEntryDate('A', [arrival('2026-11-01T01:00:00.000001Z')], 0), '2026-10-31')
})

test('entrada legada sem revisão mantém a data nula', () => {
  const legacy = arrival('2026-11-01T01:00:00.000001Z', { storeRevision: null })
  assert.equal(confirmedEntryDate('A', [legacy], 0), null)
})

test('retornar à mesma loja sem registrar eventos encerra a prova anterior', () => {
  const initial = arrival('2026-11-01T01:00:00.000001Z', { storeRevision: 0 })
  const returned = arrival('2026-11-02T15:00:00.000001Z', { storeRevision: 2 })
  assert.equal(confirmedEntryDate('A', [initial], 2), null)
  assert.equal(confirmedEntryDate('A', [initial, returned], 2), '2026-11-02')
})

test('a nova loja usa a data do aceite de transferência', () => {
  const sentFrom = '2026-11-12T15:00:00.000000Z'
  const transfer = arrival(sentFrom, {
    tipo: 'transferencia_recebida', lojaOrigemId: 'A', lojaDestinoId: 'B',
    statusNovo: null, referenciaId: 'accepted', acceptedAt: sentFrom, storeRevision: 1,
  })
  const sent = { ...transfer, tipo: 'transferencia_enviada' } satisfies TenureEvent
  assert.equal(confirmedEntryDate('B', [sent], 1), null)
  assert.equal(confirmedEntryDate('B', [transfer, sent, arrival('2026-11-01T15:00:00.000000Z')], 1), '2026-11-12')
})

test('voltar à loja de origem por reatribuição sem aceite deixa a data nula', () => {
  const original = arrival('2026-11-01T15:00:00.000000Z')
  const reassignment = {
    ...original, tipo: 'mudanca_status', statusNovo: null, lojaOrigemId: 'A', lojaDestinoId: 'B',
    timestamp: '2026-11-04T15:00:00.000000Z', storeRevision: 1,
  } satisfies TenureEvent
  const returned = { ...reassignment, lojaOrigemId: 'B', lojaDestinoId: 'A', timestamp: '2026-11-05T15:00:00.000000Z', storeRevision: 2 }
  assert.equal(confirmedEntryDate('A', [returned, reassignment, original], 2), null)
})

test('mudança de status neutra não altera a data comprovada da revisão atual', () => {
  const original = arrival('2026-11-01T15:00:00.000000Z')
  const sameStore = arrival('2026-11-05T15:00:00.000000Z', { tipo: 'mudanca_status', statusAnterior: 'caixa', statusNovo: 'montada', lojaDestinoId: null })
  assert.equal(confirmedEntryDate('A', [sameStore, original], 0), '2026-11-01')
})

test('um recibo sem aceite vinculado ou com instante divergente não comprova a entrada', () => {
  const receipt = arrival('2026-11-05T15:00:00.000005Z', {
    tipo: 'transferencia_recebida', lojaOrigemId: 'C', lojaDestinoId: 'B', statusNovo: null, referenciaId: 'unverified', storeRevision: 2,
  })
  assert.equal(confirmedEntryDate('B', [receipt], 2), null)
  assert.equal(confirmedEntryDate('B', [{ ...receipt, acceptedAt: '2026-11-05T15:00:00.000004Z' }], 2), null)
})

test('a confirmação de chegada é distinta da correção legada e do cancelamento de venda', () => {
  const transit = arrival('2026-11-01T15:00:00.000000Z', { statusNovo: 'em_transporte' })
  const confirmed = arrival('2026-11-02T15:00:00.000000Z', { tipo: 'mudanca_status', statusAnterior: 'em_transporte' })
  const cancellation = arrival('2026-11-03T15:00:00.000000Z', { tipo: 'mudanca_status', statusAnterior: 'vendida', statusNovo: 'montada' })
  assert.equal(confirmedEntryDate('A', [transit, { ...confirmed, lojaDestinoId: null }], 0), null)
  assert.equal(confirmedEntryDate('A', [transit, confirmed, cancellation], 0), '2026-11-02')
})

test('cancelar uma venda de outra loja mantém a data da entrada na loja atual', () => {
  const receiptInB = arrival('2026-11-05T12:00:00.000000Z', {
    lojaOrigemId: 'A', lojaDestinoId: 'B', storeRevision: 1,
  })
  const cancellationInA = arrival('2026-11-06T12:00:00.000000Z', {
    tipo: 'mudanca_status', statusAnterior: 'vendida', statusNovo: 'montada', storeRevision: 1,
  })
  assert.equal(confirmedEntryDate('B', [receiptInB, cancellationInA], 1), '2026-11-05')
})

test('marcos conflitantes no mesmo instante deixam a data nula', () => {
  const confirmed = arrival('2026-11-02T15:00:00.000004Z')
  const relocation = { ...confirmed, lojaOrigemId: 'A', lojaDestinoId: 'B', tipo: 'transferencia_enviada' } satisfies TenureEvent
  assert.equal(confirmedEntryDate('A', [confirmed, relocation], 0), null)
  assert.equal(confirmedEntryDate('A', [confirmed, { ...relocation, timestamp: '2026-11-02T15:00:00.000003Z' }], 0), '2026-11-02')
})

test('um evento simultâneo ou posterior em outra loja contradiz a permanência na loja atual', () => {
  const confirmed = arrival('2026-11-02T15:00:00.000000Z')
  const assembly = arrival('2026-11-04T15:00:00.000000Z', {
    tipo: 'mudanca_status', lojaOrigemId: 'B', lojaDestinoId: null, statusAnterior: 'caixa', statusNovo: 'montada',
  })
  assert.equal(confirmedEntryDate('A', [confirmed, assembly], 0), null)
  assert.equal(confirmedEntryDate('A', [confirmed, { ...assembly, timestamp: confirmed.timestamp }], 0), null)
})
