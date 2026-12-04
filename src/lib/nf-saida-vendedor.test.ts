import test from 'node:test'
import assert from 'node:assert/strict'
import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'
import { MENSAGEM_SO_VENDEDOR, podeReceberPermissaoNfSaida, recusaDoAlvoNfSaida, recusaDoPedidoNfSaida, trocouLojaOuPapel } from './nf-saida-vendedor'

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

test('trocar a loja ou o papel conta como troca; salvar com os mesmos valores não conta', () => {
  const atual = { papel: 'vendedor', lojaId: 'a' }
  assert.equal(trocouLojaOuPapel(atual, { papel: 'vendedor', lojaId: 'b' }), true, 'troca de loja')
  assert.equal(trocouLojaOuPapel(atual, { papel: 'mecanico', lojaId: 'a' }), true, 'troca de papel')
  assert.equal(trocouLojaOuPapel(atual, { papel: 'vendedor', lojaId: 'a' }), false, 'sem troca')
})
