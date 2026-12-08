import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

import { lerCampoChave, MENSAGEM_CHAVE_INVALIDA } from './escopo-e-formulario'

const CHAVE = 'mcb_live_' + 'a1'.repeat(20)

test('campo vazio ou só espaços mantém a chave', () => {
  assert.deepEqual(lerCampoChave('', false), { acao: 'manter' })
  assert.deepEqual(lerCampoChave('   ', false), { acao: 'manter' })
  assert.deepEqual(lerCampoChave(null, false), { acao: 'manter' })
})

test('chave válida com espaços e quebra de linha é aparada', () => {
  assert.deepEqual(lerCampoChave(`  ${CHAVE}\n`, false), { acao: 'gravar', chave: CHAVE })
})

test('chave inválida lança a mensagem combinada', () => {
  assert.throws(() => lerCampoChave('mcb_test_' + 'a'.repeat(40), false), { message: MENSAGEM_CHAVE_INVALIDA })
  assert.equal(MENSAGEM_CHAVE_INVALIDA, 'Chave da API inválida: começa com mcb_live_ e tem 40 letras e números depois')
})

test('remover vence qualquer texto no campo, até um inválido', () => {
  assert.deepEqual(lerCampoChave(CHAVE, true), { acao: 'remover' })
  assert.deepEqual(lerCampoChave('lixo', true), { acao: 'remover' })
})
