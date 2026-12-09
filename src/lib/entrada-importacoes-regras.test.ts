// Relatório de importações da Entrada (#654): uma linha por NF, com a primeira gravação e as contagens.
import test from 'node:test'
import assert from 'node:assert/strict'
import { agruparImportacoes, motosDaImportacao, periodoPadrao, type LinhaDeEntrada } from './entrada-importacoes-regras'

const linha = (nf: string, data: string, usuarioNome: string, lojaOrigemId: string | null = null): LinhaDeEntrada =>
  ({ nf, data, usuarioNome, lojaOrigemId })

test('uma importação por NF, com entradas novas e movidas separadas', () => {
  const r = agruparImportacoes([
    linha('9901', '2026-12-05T13:00:00.000Z', 'Ana'),
    linha('9901', '2026-12-05T13:00:00.000Z', 'Ana'),
    linha('9901', '2026-12-05T13:00:00.000Z', 'Ana', 'loja-b'),
  ])
  assert.deepEqual(r, [{ nf: '9901', data: '2026-12-05T13:00:00.000Z', quemRegistrou: 'Ana', entradas: 2, movidas: 1 }])
})

test('data e quem registrou vêm da primeira gravação da NF, não da última linha listada', () => {
  const [n] = agruparImportacoes([
    linha('9901', '2026-12-05T15:00:00.000Z', 'Caio'),
    linha('9901', '2026-12-05T13:00:00.000Z', 'Ana'),
  ])
  assert.equal(n.data, '2026-12-05T13:00:00.000Z')
  assert.equal(n.quemRegistrou, 'Ana')
})

test('ordena da gravação mais recente para a mais antiga, qualquer que seja a ordem da entrada', () => {
  const r = agruparImportacoes([
    linha('1', '2026-12-01T10:00:00.000Z', 'A'),
    linha('2', '2026-12-07T10:00:00.000Z', 'A'),
    linha('3', '2026-12-04T10:00:00.000Z', 'A'),
  ])
  assert.deepEqual(r.map(i => i.nf), ['2', '3', '1'])
})

test('sem linha, não há importação', () => {
  assert.deepEqual(agruparImportacoes([]), [])
})

test('padrão é hoje e os 6 dias anteriores, 7 dias de Brasília contando hoje', () => {
  assert.deepEqual(periodoPadrao('2026-12-08'), { de: '2026-12-02', ate: '2026-12-08' })
  assert.deepEqual(periodoPadrao('2026-12-03'), { de: '2026-11-27', ate: '2026-12-03' })
})

// Detalhe da NF (#655): as motos saem com o rótulo da situação, na ordem do chassi.
test('situação: moto sem loja de origem sai "Entrada"; com loja de origem, "Movida de outro CNPJ"', () => {
  const r = motosDaImportacao([
    { chassi: 'CH1', modelo: 'M', lojaOrigemId: null },
    { chassi: 'CH2', modelo: 'M', lojaOrigemId: 'loja-b' },
  ])
  assert.deepEqual(r.map(m => m.situacao), ['Entrada', 'Movida de outro CNPJ'])
})

test('motos saem em ordem de chassi, para conferir moto a moto, qualquer que seja a ordem de entrada', () => {
  const r = motosDaImportacao([
    { chassi: 'CH3', modelo: 'M', lojaOrigemId: null },
    { chassi: 'CH1', modelo: 'M', lojaOrigemId: null },
    { chassi: 'CH2', modelo: 'M', lojaOrigemId: 'loja-b' },
  ])
  assert.deepEqual(r.map(m => m.chassi), ['CH1', 'CH2', 'CH3'])
})
