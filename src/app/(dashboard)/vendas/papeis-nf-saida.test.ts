import { test } from 'node:test'
import assert from 'node:assert/strict'
import { podeAcompanharNfNaVenda, podeConfigurarFiscal, podeDevolverNf, podeDevolverNota, podeEmitirNfNaVenda, podeOperarNfSaida } from './papeis-nf-saida'
import { podeDevolver } from '@/lib/notagateway/devolucao'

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

test('devolução: quem opera a NF de saída devolve; vendedor e mecânico não', () => {
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm']) assert.equal(podeDevolverNf(papel), true, papel)
  for (const papel of ['vendedor', 'mecanico', 'motorista', 'cargo']) assert.equal(podeDevolverNf(papel), false, papel)
})

const agora = new Date('2026-12-11T12:00:00Z')
const nota = {
  status: 'Autorizada', ambiente: 'Producao', chave: '3'.repeat(44), numero: '1234', temDadosDaVenda: true,
  dataAutorizacao: new Date(agora.getTime() - 3 * 24 * 3600 * 1000).toISOString(),
}

test('podeDevolverNota: a permissão vem antes da regra da nota; aux_adm recebe a regra de podeDevolver', () => {
  assert.deepEqual(podeDevolverNota('aux_adm', nota, agora), { ok: true })
  assert.equal(podeDevolverNota('vendedor', nota, agora).ok, false)
  const recente = { ...nota, dataAutorizacao: new Date(agora.getTime() - 3600 * 1000).toISOString() }
  assert.deepEqual(podeDevolverNota('aux_adm', recente, agora), podeDevolver(recente, agora))
  assert.deepEqual(podeDevolverNota('vendedor', recente, agora), { ok: false, erro: 'Sem permissão para emitir NF de devolução' })
})
