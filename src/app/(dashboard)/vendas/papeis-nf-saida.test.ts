import { test } from 'node:test'
import assert from 'node:assert/strict'
import { podeAcompanharNfNaVenda, podeConfigurarFiscal, podeEmitirNfNaVenda, podeOperarNfSaida } from './papeis-nf-saida'

test('#536 botão de emitir: admin como antes, com ou sem NF viva; vendedor só na venda da lista sem NF viva', () => {
  assert.equal(podeEmitirNfNaVenda('admin_geral', 'v1', [], ['v1']), true)
  assert.equal(podeEmitirNfNaVenda('aux_adm', 'v1', [], ['v1']), true)
  assert.equal(podeEmitirNfNaVenda('vendedor', 'v1', ['v1'], []), true)
  assert.equal(podeEmitirNfNaVenda('vendedor', 'v1', ['v1'], ['v1']), false)
  assert.equal(podeEmitirNfNaVenda('vendedor', 'v2', ['v1'], []), false)
})

test('emite a NF de saída (e preenche o RENAVE): admin_geral, admin_socio e aux_adm; configura o fiscal: só os sócios', () => {
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm']) assert.equal(podeOperarNfSaida(papel), true, papel)
  for (const papel of ['vendedor', 'mecanico', 'motorista', 'cargo']) assert.equal(podeOperarNfSaida(papel), false, papel)
  assert.equal(podeConfigurarFiscal('aux_adm'), false)
})

test('#567: com a NF viva em andamento, o vendedor acompanha a venda da lista e não emite outra', () => {
  assert.equal(podeAcompanharNfNaVenda('vendedor', 'v1', ['v1'], ['v1']), true)
  assert.equal(podeEmitirNfNaVenda('vendedor', 'v1', ['v1'], ['v1']), false)
  assert.equal(podeAcompanharNfNaVenda('vendedor', 'v2', ['v1'], ['v1']), false)
})

test('#567: NF que não é viva (ex.: Negada) não vira acompanhamento: o vendedor emite', () => {
  assert.equal(podeAcompanharNfNaVenda('vendedor', 'v1', ['v1'], []), false)
  assert.equal(podeEmitirNfNaVenda('vendedor', 'v1', ['v1'], []), true)
})

test('#567: operador não recebe o acompanhamento, com ou sem NF viva', () => {
  assert.equal(podeAcompanharNfNaVenda('aux_adm', 'v1', ['v1'], ['v1']), false)
})
