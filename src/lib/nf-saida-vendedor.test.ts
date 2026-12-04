import test from 'node:test'
import assert from 'node:assert/strict'
import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'
import { MENSAGEM_SO_VENDEDOR, permissaoAposCadastro, podeReceberPermissaoNfSaida, recusaDoAlvoNfSaida, recusaDoPedidoNfSaida } from './nf-saida-vendedor'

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

test('trocar a loja ou o papel zera a permissão; sem troca, ela fica como estava', () => {
  const ligada = { papel: 'vendedor', lojaId: 'a', emiteNfSaida: true }
  const desligada = { ...ligada, emiteNfSaida: false }
  assert.equal(permissaoAposCadastro(ligada, { papel: 'vendedor', lojaId: 'b' }), false, 'troca de loja')
  assert.equal(permissaoAposCadastro(ligada, { papel: 'mecanico', lojaId: 'a' }), false, 'troca de papel')
  assert.equal(permissaoAposCadastro(ligada, { papel: 'vendedor', lojaId: 'a' }), true, 'sem troca, ligada continua ligada')
  assert.equal(permissaoAposCadastro(desligada, { papel: 'vendedor', lojaId: 'a' }), false, 'sem troca, desligada continua desligada')
})
