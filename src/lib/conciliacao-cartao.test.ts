import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dataBrt, linhaEstornada, linhaServePagamento, linhasDaBusca, rotuloCurtoDaLinha, rotuloDaLinha } from './conciliacao-cartao'

test('rótulo curto da linha na lista da conciliação', () => {
  assert.equal(rotuloCurtoDaLinha('credito', 3), 'Cré 3x')
  assert.equal(rotuloCurtoDaLinha('debito', 1), 'Déb')
  assert.equal(rotuloCurtoDaLinha('pix', 1), 'PIX')
  assert.equal(rotuloCurtoDaLinha('saldo_mp', 1), 'Saldo MP')
})

test('rótulo da linha na sugestão do painel de pagamentos', () => {
  assert.equal(rotuloDaLinha('credito'), 'Crédito')
  assert.equal(rotuloDaLinha('debito'), 'Débito')
  assert.equal(rotuloDaLinha('pix'), 'PIX')
  assert.equal(rotuloDaLinha('saldo_mp'), 'Saldo Mercado Pago')
})

// #51 (PR6b): a tela esconde Vincular/Desvincular pela mesma regra com que o servidor recusa (cartao-status.ts).
test('linhaEstornada: só o status de estorno do Mercado Pago', () => {
  assert.equal(linhaEstornada('estornado'), true)
  for (const status of ['aprovado', 'approved', '']) assert.equal(linhaEstornada(status), false)
})

// #307: a tabela de quem cobre o quê. Saldo MP cobre PIX e não cartão; crédito e débito seguem cobrindo cartão.
test('linhaServePagamento: saldo MP e pix cobrem PIX; crédito e débito cobrem cartão e não PIX', () => {
  assert.equal(linhaServePagamento('saldo_mp', 'pix'), true)
  assert.equal(linhaServePagamento('saldo_mp', 'cartao_credito'), false)
  assert.equal(linhaServePagamento('pix', 'pix'), true)
  assert.equal(linhaServePagamento('credito', 'pix'), false)
  assert.equal(linhaServePagamento('credito', 'link_pagamento'), true)
  assert.equal(linhaServePagamento(undefined, 'cartao_debito'), true)
})

test('linhasDaBusca: a busca de cartão não traz saldo MP; a busca de PIX traz', () => {
  assert.deepEqual([...linhasDaBusca('cartao')].sort(), ['credito', 'debito'])
  assert.deepEqual([...linhasDaBusca('pix')].sort(), ['pix', 'saldo_mp'])
})

test('venda depois das 21h fica no dia certo em Brasília', () => {
  // 01:20Z do dia 04 é 22:20 do dia 03 em Brasília.
  assert.equal(dataBrt('2026-08-04T01:20:00.000Z'), '2026-08-03')
})

test('venda no meio da tarde fica no mesmo dia', () => {
  assert.equal(dataBrt('2026-08-03T19:28:52.425Z'), '2026-08-03')
})

test('data inválida estoura em vez de gravar dia errado', () => {
  assert.throws(() => dataBrt('ontem'))
})

test('com offset -03:00 (PagueVeloz), 22:30 do dia 07 continua no dia 07', () => {
  assert.equal(dataBrt('2026-07-07T22:30:00.000-03:00'), '2026-07-07')
})
