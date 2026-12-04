import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hojeBrt } from './data-venda'
import {
  descreverForma,
  formaVigenteNoMes,
  lerPedidoDeForma,
  mesDaVigencia,
  planejarTrocaDeForma,
  situacaoDaForma,
  type LinhaDeForma,
} from './comissao-forma'

const UUID = '3f2c9a4e-1b7d-4c8e-9a10-5d6e7f8a9b0c'
const linhas: LinhaDeForma[] = [
  { vigenciaInicio: '2026-03', forma: 'forma_1' },
  { vigenciaInicio: '2026-09', forma: 'forma_2' },
]

test('grupo sem nenhuma linha está sem forma em qualquer mês', () => {
  assert.equal(formaVigenteNoMes([], '2026-12'), 'sem_forma')
})

test('a forma de um mês é a última que começou até ele', () => {
  assert.equal(formaVigenteNoMes(linhas, '2026-02'), 'sem_forma')
  assert.equal(formaVigenteNoMes(linhas, '2026-03'), 'forma_1')
  assert.equal(formaVigenteNoMes(linhas, '2026-08'), 'forma_1')
  assert.equal(formaVigenteNoMes(linhas, '2026-09'), 'forma_2')
  assert.equal(formaVigenteNoMes(linhas, '2026-12'), 'forma_2')
})

test('a vigência de uma troca é o mês seguinte ao de hoje em Brasília, com virada de ano', () => {
  assert.equal(mesDaVigencia(hojeBrt(new Date('2027-01-01T02:30:00Z'))), '2027-01')
  assert.equal(mesDaVigencia('2026-12-03'), '2027-01')
  assert.equal(mesDaVigencia('2026-03-15'), '2026-04')
})

test('troca sem linha do mês seguinte grava a nova forma para esse mês', () => {
  assert.deepEqual(
    planejarTrocaDeForma([], '2027-01', 'forma_1'),
    { vigenciaInicio: '2027-01', de: 'sem_forma', para: 'forma_1' },
  )
})

test('pedir a forma que já vale para o mês seguinte não grava nada', () => {
  assert.equal(planejarTrocaDeForma(linhas, '2027-01', 'forma_2'), null)
  assert.equal(planejarTrocaDeForma([], '2027-01', 'sem_forma'), null)
})

test('segunda troca no mesmo mês parte da forma pendente, não da de hoje', () => {
  const comPendente: LinhaDeForma[] = [...linhas, { vigenciaInicio: '2027-01', forma: 'forma_1' }]
  assert.deepEqual(
    planejarTrocaDeForma(comPendente, '2027-01', 'sem_forma'),
    { vigenciaInicio: '2027-01', de: 'forma_1', para: 'sem_forma' },
  )
  assert.equal(planejarTrocaDeForma(comPendente, '2027-01', 'forma_1'), null)
})

test('escolher a forma que vale hoje desfaz a troca pendente: a linha do mês seguinte sai', () => {
  const comPendente: LinhaDeForma[] = [...linhas, { vigenciaInicio: '2027-01', forma: 'forma_1' }]
  assert.deepEqual(
    planejarTrocaDeForma(comPendente, '2027-01', 'forma_2'),
    { vigenciaInicio: '2027-01', de: 'forma_1', para: 'forma_2', desfaz: true },
  )
  assert.deepEqual(
    planejarTrocaDeForma([{ vigenciaInicio: '2027-01', forma: 'forma_1' }], '2027-01', 'sem_forma'),
    { vigenciaInicio: '2027-01', de: 'forma_1', para: 'sem_forma', desfaz: true },
  )
})

test('linha do mês seguinte igual à de hoje não é troca pendente: a situação não a mostra e o plano é vazio', () => {
  const comIgual: LinhaDeForma[] = [...linhas, { vigenciaInicio: '2027-01', forma: 'forma_2' }]
  assert.deepEqual(situacaoDaForma(comIgual, '2026-12'), { atual: { forma: 'forma_2', desdeMes: '2026-09' }, proxima: null })
  assert.equal(planejarTrocaDeForma(comIgual, '2027-01', 'forma_2'), null)
})

test('pedido de forma com grupo inválido devolve a frase de grupo não encontrado', () => {
  const r = lerPedidoDeForma({ grupoId: 'nao-e-uuid', forma: 'forma_1' })
  assert.deepEqual(r, { ok: false, erro: 'Grupo não encontrado' })
})

test('pedido de forma fora da lista ou sem forma devolve pedido inválido', () => {
  assert.deepEqual(lerPedidoDeForma({ grupoId: UUID, forma: 'forma_3' }), { ok: false, erro: 'Pedido inválido' })
  assert.deepEqual(lerPedidoDeForma({ grupoId: UUID }), { ok: false, erro: 'Pedido inválido' })
  assert.deepEqual(lerPedidoDeForma(null), { ok: false, erro: 'Pedido inválido' })
})

test('pedido de forma válido sai só com grupo e forma', () => {
  const r = lerPedidoDeForma({ grupoId: UUID, forma: 'forma_2', vigenciaInicio: '2000-01', criadoPor: 'outro' })
  assert.deepEqual(r, { ok: true, pedido: { grupoId: UUID, forma: 'forma_2' } })
})

test('rótulo de cada forma é o da tela', () => {
  assert.equal(descreverForma('sem_forma'), 'Sem forma')
  assert.equal(descreverForma('forma_1'), 'Forma 1 (valor cheio das motos)')
  assert.equal(descreverForma('forma_2'), 'Forma 2 (líquido da comissão)')
})

test('situação mostra a forma de hoje com a data em que começou e a troca que ainda não valeu', () => {
  assert.deepEqual(situacaoDaForma([], '2026-12'), { atual: { forma: 'sem_forma', desdeMes: null }, proxima: null })
  assert.deepEqual(situacaoDaForma(linhas, '2026-12'), {
    atual: { forma: 'forma_2', desdeMes: '2026-09' },
    proxima: null,
  })
  const comTroca: LinhaDeForma[] = [...linhas, { vigenciaInicio: '2027-01', forma: 'sem_forma' }]
  assert.deepEqual(situacaoDaForma(comTroca, '2026-12'), {
    atual: { forma: 'forma_2', desdeMes: '2026-09' },
    proxima: { forma: 'sem_forma', mes: '2027-01' },
  })
  assert.deepEqual(situacaoDaForma(comTroca, '2027-01'), {
    atual: { forma: 'sem_forma', desdeMes: '2027-01' },
    proxima: null,
  })
})
