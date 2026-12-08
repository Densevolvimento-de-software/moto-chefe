import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

import { chaveValida, cifrarChave, finalDaChave, lerChave, normalizarChave } from './chave'

const CHAVE = 'mcb_live_' + 'a1'.repeat(20)

test('chaveValida aceita mcb_live_ com 40 caracteres alfanuméricos', () => {
  assert.equal(chaveValida(CHAVE), true)
})

test('chaveValida recusa tamanho errado e prefixo de teste', () => {
  assert.equal(chaveValida('mcb_live_' + 'a'.repeat(39)), false)
  assert.equal(chaveValida('mcb_live_' + 'a'.repeat(41)), false)
  assert.equal(chaveValida('mcb_test_' + 'a'.repeat(40)), false)
})

test('normalizarChave apara espaços e quebra de linha', () => {
  assert.equal(normalizarChave('  mcb_live_X\n'), 'mcb_live_X')
})

test('cifrarChave e lerChave fazem ida e volta, sem a chave em claro no pacote', () => {
  const pacote = cifrarChave(CHAVE)
  assert.equal(pacote.includes(CHAVE), false)
  assert.equal(lerChave(pacote), CHAVE)
})

test('lerChave de coluna nula devolve null', () => {
  assert.equal(lerChave(null), null)
})

test('finalDaChave devolve os 4 últimos caracteres', () => {
  assert.equal(finalDaChave(CHAVE), CHAVE.slice(-4))
})
