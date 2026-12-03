import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RegraFolha } from './folha'
import { calcularComissaoForma2, mesDeReferencia, percentualDaComissao } from './comissao-painel'

const regra = (over: Partial<RegraFolha>): RegraFolha => ({
  id: 'r', usuarioId: 'u', tipo: 'comissao', base: 'proprias_motos', percentual: '1.000',
  vigenciaInicio: null, vigenciaFim: null, descricao: null, ...over,
})

test('mês de referência: período de mês inteiro usa o mês do período e conta como mês inteiro', () => {
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-11-01', dataFim: '2026-11-30' }, '2026-12'), { mes: '2026-11', mesInteiro: true })
})

test('mês de referência: período parcial ou que começa no meio do mês usa o mês de hoje e não é mês inteiro', () => {
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-12-01', dataFim: '2026-12-15' }, '2026-12'), { mes: '2026-12', mesInteiro: false })
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-11-15', dataFim: '2026-12-15' }, '2026-12'), { mes: '2026-12', mesInteiro: false })
})

test('mês de referência: fevereiro bissexto fecha em 29 e não em 28', () => {
  assert.equal(mesDeReferencia({ dataInicio: '2028-02-01', dataFim: '2028-02-29' }, '2026-12').mesInteiro, true)
  assert.equal(mesDeReferencia({ dataInicio: '2028-02-01', dataFim: '2028-02-28' }, '2026-12').mesInteiro, false)
})

test('percentual: vale a regra de moto própria vigente; regra de peças não entra', () => {
  const regras = [regra({ percentual: '1.500' }), regra({ base: 'proprias_pecas', percentual: '5.000' })]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), 1.5)
})

test('percentual: base padrão conta como moto própria só para o papel vendedor', () => {
  const regras = [regra({ base: 'padrao', percentual: '0.800' })]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), 0.8)
  assert.equal(percentualDaComissao(regras, 'aux_adm', '2026-11'), null)
})

test('percentual: regra encerrada, futura ou de premiação não vale; sem regra é null, não zero', () => {
  const regras = [
    regra({ vigenciaFim: '2026-10', percentual: '2.000' }),
    regra({ vigenciaInicio: '2026-12', percentual: '3.000' }),
    regra({ tipo: 'premiacao', percentual: '4.000' }),
  ]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), null)
})

test('percentual: regra com vigência a partir do mês e regra sempre vigente valem no mês', () => {
  assert.equal(percentualDaComissao([regra({ vigenciaInicio: '2026-11', percentual: '1.000' })], 'vendedor', '2026-11'), 1)
  assert.equal(percentualDaComissao([regra({ vigenciaInicio: null, percentual: '1.000' })], 'vendedor', '2026-11'), 1)
})

test('percentual: duas regras de moto própria no mês não somam; vale a de vigência mais recente', () => {
  const regras = [regra({ vigenciaInicio: null, percentual: '1.000' }), regra({ vigenciaInicio: '2026-11', percentual: '2.000' })]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), 2)
})

test('forma 2, mês inteiro: comissão é o líquido da comissão vezes o percentual; taxas são cheio menos líquido', () => {
  const r = calcularComissaoForma2({ liquido: 183040, liquidoAnt: 156750, cheio: 201570, percentual: 1, mesInteiro: true })
  assert.deepEqual(r, { situacao: 'valor', comissao: 1830.4, comissaoAnt: 1567.5, taxas: 18530 })
})

test('forma 2, mês inteiro sem regra: situação "sem_regra" e comissão nula (nunca zero)', () => {
  const r = calcularComissaoForma2({ liquido: 1000, liquidoAnt: 0, cheio: 1000, percentual: null, mesInteiro: true })
  assert.equal(r.situacao, 'sem_regra')
  assert.equal(r.comissao, null)
})

test('forma 2, período que não é mês inteiro: situação "por_mes" e comissão nula, mesmo com regra', () => {
  const r = calcularComissaoForma2({ liquido: 1000, liquidoAnt: 0, cheio: 1000, percentual: 1, mesInteiro: false })
  assert.equal(r.situacao, 'por_mes')
  assert.equal(r.comissao, null)
})
