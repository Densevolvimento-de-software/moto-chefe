import test from 'node:test'
import assert from 'node:assert/strict'
import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'
import { lojaComPermissaoNf, MENSAGEM_SO_VENDEDOR, podeReceberPermissaoNfSaida, recusaDaVendaParaVendedor, recusaDoAlvoNfSaida, recusaDoPedidoNfSaida } from './nf-saida-vendedor'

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

const vendedorNaLoja = { papel: 'vendedor', emiteNfSaida: true, lojaDoUsuario: 'a', lojaDaVenda: 'a', liberadaNaLoja: true, liberadaNoEmissor: true }

test('vendedor com a permissão, na própria loja e com a função liberada nas duas pontas, pode emitir e ver', () => {
  assert.equal(recusaDaVendaParaVendedor(vendedorNaLoja), null)
})

test('venda de outra loja recusa como "fora da loja", com ou sem permissão, e sem loja também', () => {
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, lojaDaVenda: 'b' }), 'fora_da_loja')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, lojaDaVenda: 'b', emiteNfSaida: false }), 'fora_da_loja')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, lojaDoUsuario: null }), 'fora_da_loja')
})

test('sem a permissão recusa, mesmo com a função liberada; papel que não é vendedor também', () => {
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, emiteNfSaida: false }), 'sem_permissao')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, papel: 'mecanico' }), 'sem_permissao')
})

test('com a permissão, a função desligada na loja ou no grupo que emite dá liberação desligada', () => {
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, liberadaNaLoja: false }), 'liberacao_desligada')
  assert.equal(recusaDaVendaParaVendedor({ ...vendedorNaLoja, liberadaNoEmissor: false }), 'liberacao_desligada')
})

test('o botão aparece na loja do vendedor só com a permissão e a função liberada nela', () => {
  const vendedor = { papel: 'vendedor', emiteNfSaida: true, lojaId: 'a', liberadaNaLoja: true }
  assert.equal(lojaComPermissaoNf(vendedor), 'a')
  assert.equal(lojaComPermissaoNf({ ...vendedor, emiteNfSaida: false }), null)
  assert.equal(lojaComPermissaoNf({ ...vendedor, liberadaNaLoja: false }), null)
  assert.equal(lojaComPermissaoNf({ ...vendedor, papel: 'mecanico' }), null)
  assert.equal(lojaComPermissaoNf({ ...vendedor, lojaId: null }), null)
})
