import test from 'node:test'
import assert from 'node:assert/strict'
import { FALHA_DE_REDE, FALHA_SEM_RESPOSTA, mensagemDeFalhaDeChamada } from './falha-sem-resposta'

test('TypeError recebe a frase de falha de rede; o resto recebe a frase compartilhada', () => {
  assert.equal(mensagemDeFalhaDeChamada(new TypeError('Failed to fetch')), FALHA_DE_REDE)
  assert.equal(mensagemDeFalhaDeChamada(new Error('erro interno')), FALHA_SEM_RESPOSTA)
  assert.equal(mensagemDeFalhaDeChamada('texto solto'), FALHA_SEM_RESPOSTA)
})
