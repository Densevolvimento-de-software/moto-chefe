import test from 'node:test'
import assert from 'node:assert/strict'
import { FALHA_SEM_CONEXAO, FALHA_SEM_RESPOSTA, mensagemDeFalhaDeChamada } from './falha-sem-resposta'

test('falha de rede vira a frase de conexão; qualquer outra falha vira a frase compartilhada', () => {
  assert.equal(mensagemDeFalhaDeChamada(new TypeError('Failed to fetch')), FALHA_SEM_CONEXAO)
  assert.equal(mensagemDeFalhaDeChamada(new Error('erro interno')), FALHA_SEM_RESPOSTA)
  assert.equal(mensagemDeFalhaDeChamada('texto solto'), FALHA_SEM_RESPOSTA)
})
