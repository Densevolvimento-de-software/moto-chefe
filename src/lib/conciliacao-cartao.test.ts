import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linhaEstornada, linhaServePagamento, linhasDaBusca, rotuloCurtoDaLinha, rotuloDaLinha } from './conciliacao-cartao'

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
