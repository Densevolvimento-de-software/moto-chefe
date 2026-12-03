import test from 'node:test'
import assert from 'node:assert/strict'
import type { AssinaturaChecklist } from './checklist-pendencia'
import { lojasDoModulo, metricasDasPendencias, pendenciasDasVendas, type VendaParaPendencia } from './pendencias-checklist'

// Datas literais (Brasília = UTC-3), para o teste não depender da função que ele testa.
const DESDE = new Date('2026-08-12T03:00:00.000Z')
const DEPOIS = new Date('2026-09-01T15:00:00.000Z')
const ANTES_DO_CORTE = new Date('2026-08-11T15:00:00.000Z')
const FREIOS = 'Freios em funcionamento'

const COM_NAO = { itens: { [FREIOS]: 'nao', 'Chave de ignição': 'ok' }, observacoes: '' }
const SEM_NAO = { itens: { 'Chave de ignição': 'ok', [FREIOS]: 'na' }, observacoes: '' }
const digital = (respostas: unknown, assinadoEm = '2026-09-02T10:00:00Z'): AssinaturaChecklist =>
  ({ modo: 'digital', respostas, assinadoEm: new Date(assinadoEm) })

const venda = (over: Partial<VendaParaPendencia> = {}): VendaParaPendencia => ({
  id: 'venda-1', numero: 31601, dataVenda: DEPOIS, lojaNome: 'Loja A', modelo: 'S3 Urban',
  clienteNome: 'Cliente', assinadas: [digital(COM_NAO)], ...over,
})

test('aux_adm vê só a própria loja', () => {
  assert.deepEqual(lojasDoModulo({ papel: 'aux_adm', lojaId: 'loja-a' }, ['loja-a', 'loja-b']), ['loja-a'])
})

test('aux_adm sem loja não vê nenhuma', () => {
  assert.deepEqual(lojasDoModulo({ papel: 'aux_adm', lojaId: null }, ['loja-a']), [])
})

test('admin vê as lojas do grupo ativo', () => {
  assert.deepEqual(lojasDoModulo({ papel: 'admin_socio', lojaId: null }, ['loja-a', 'loja-b']), ['loja-a', 'loja-b'])
})

test('entram só as vendas com NÃO, com o texto dos itens marcados', () => {
  const pendencias = pendenciasDasVendas([venda({ id: 'com-nao' }), venda({ id: 'sem-nao', assinadas: [digital(SEM_NAO)] })], DESDE)
  assert.deepEqual(pendencias.map(p => [p.vendaId, p.itens]), [['com-nao', [FREIOS]]])
})

test('venda sem checklist assinada não entra', () => {
  assert.deepEqual(pendenciasDasVendas([venda({ assinadas: [] })], DESDE), [])
})

test('venda antes de 12/08 não entra, mesmo com NÃO', () => {
  assert.deepEqual(pendenciasDasVendas([venda({ dataVenda: ANTES_DO_CORTE })], DESDE), [])
})

test('checklist em papel mais recente tira a venda da lista', () => {
  const noPapel: AssinaturaChecklist = { modo: 'papel', respostas: null, assinadoEm: new Date('2026-09-05T10:00:00Z') }
  assert.deepEqual(pendenciasDasVendas([venda({ assinadas: [digital(COM_NAO), noPapel] })], DESDE), [])
})

test('métrica: com pendência e abertas são o tamanho da lista; tratadas fica zero até a #450', () => {
  const pendencias = pendenciasDasVendas([venda({ id: 'a' }), venda({ id: 'b' })], DESDE)
  assert.deepEqual(metricasDasPendencias(pendencias), { comPendencia: 2, abertas: 2, tratadas: 0 })
})
