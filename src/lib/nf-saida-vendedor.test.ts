import test from 'node:test'
import assert from 'node:assert/strict'
import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'
import { MENSAGEM_FALHA_SERVIDOR_NF, MENSAGEM_SEM_CONEXAO_NF, MENSAGEM_SO_VENDEDOR, mensagemDeFalhaNfSaida, podeReceberPermissaoNfSaida, recusaDoAlvoNfSaida, recusaDoPedidoNfSaida } from './nf-saida-vendedor'

test('pedido sim ou não passa; qualquer outro valor recebe "Pedido inválido"', () => {
  assert.equal(recusaDoPedidoNfSaida(true), null)
  assert.equal(recusaDoPedidoNfSaida(false), null)
  for (const pedido of ['true', 'false', 1, 0, null, undefined]) {
    assert.equal(recusaDoPedidoNfSaida(pedido), MENSAGEM_PEDIDO_INVALIDO, String(pedido))
  }
})

test('só o vendedor passa; os demais papéis recebem a frase de só vendedor', () => {
  assert.equal(recusaDoAlvoNfSaida('vendedor'), null)
  for (const papel of ['mecanico', 'aux_adm', 'admin_socio', 'motorista']) {
    assert.equal(recusaDoAlvoNfSaida(papel), MENSAGEM_SO_VENDEDOR, papel)
  }
})

test('a tela pergunta podeReceber: só o vendedor é verdadeiro', () => {
  assert.equal(podeReceberPermissaoNfSaida('vendedor'), true)
  for (const papel of ['mecanico', 'aux_adm', 'admin_socio', 'motorista']) {
    assert.equal(podeReceberPermissaoNfSaida(papel), false, papel)
  }
})

test('falha de rede vira a frase de conexão; qualquer outra falha vira a frase do servidor', () => {
  assert.equal(mensagemDeFalhaNfSaida(new TypeError('Failed to fetch')), MENSAGEM_SEM_CONEXAO_NF)
  assert.equal(mensagemDeFalhaNfSaida(new Error('erro interno')), MENSAGEM_FALHA_SERVIDOR_NF)
  assert.equal(mensagemDeFalhaNfSaida('texto solto'), MENSAGEM_FALHA_SERVIDOR_NF)
})
