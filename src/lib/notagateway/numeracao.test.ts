// Regras puras da numeração da NF-e no painel do CNPJ (#628, PR11a).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sugestaoDaNumeracao } from './numeracao'

test('homologação sem numeração configurada: sugere série 2, número 1', () => {
  assert.deepEqual(sugestaoDaNumeracao('Homologacao', null), { serie: '2', proximoNumero: 1 })
})

test('homologação já configurada: não sugere nada', () => {
  assert.equal(sugestaoDaNumeracao('Homologacao', { serie: '9', proximoNumero: 40 }), null)
})

test('produção, configurada ou não, nunca recebe sugestão: o número de produção não se adivinha', () => {
  assert.equal(sugestaoDaNumeracao('Producao', null), null)
  assert.equal(sugestaoDaNumeracao('Producao', { serie: '1', proximoNumero: 40 }), null)
})
