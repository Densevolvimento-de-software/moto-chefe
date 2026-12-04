import { test } from 'node:test'
import assert from 'node:assert/strict'
import { motivoParaVendedor, MENSAGEM_MOTIVO_DA_ADMINISTRACAO } from './motivo-vendedor'

test('motivo de recusa da NG gravado pela administração: o vendedor lê a frase neutra', () => {
  assert.equal(
    motivoParaVendedor('Nota Gateway recusou a nota: empresa X não encontrada em /v2/empresas/X/nf-e', true),
    MENSAGEM_MOTIVO_DA_ADMINISTRACAO,
  )
})

test('motivo de recusa gravado pelo vendedor, já cortado, passa igual', () => {
  assert.equal(motivoParaVendedor('Nota Gateway recusou a nota: HTTP 400', false), 'Nota Gateway recusou a nota: HTTP 400')
})

test('motivo da SEFAZ passa igual, seja quem for a gravar', () => {
  assert.equal(motivoParaVendedor('478 - Rejeição: ano da nota', true), '478 - Rejeição: ano da nota')
  assert.equal(motivoParaVendedor('478 - Rejeição: ano da nota', false), '478 - Rejeição: ano da nota')
})

test('nota sem motivo continua sem motivo', () => {
  assert.equal(motivoParaVendedor(null, true), null)
})
