// Leitura do pedido da opção de metas individuais (#441): só grupo e ligada passam; o resto do objeto some.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lerPedidoDeOpcao, MENSAGEM_GRUPO_NAO_ENCONTRADO, MENSAGEM_PEDIDO_INVALIDO } from './metas-individuais-opcao'

const GRUPO = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e'

test('aceita grupo e ligada e devolve só esses dois campos', () => {
  const r = lerPedidoDeOpcao({ grupoId: GRUPO, ligada: true, contaId: 'x', nome: 'Trocado', ativo: false })
  assert.deepEqual(r, { ok: true, pedido: { grupoId: GRUPO, ligada: true } })
})

test('grupo que não é uuid recebe "Grupo não encontrado", a mesma frase de grupo inexistente', () => {
  assert.deepEqual(lerPedidoDeOpcao({ grupoId: 'abc', ligada: true }), { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO })
  assert.deepEqual(lerPedidoDeOpcao({ grupoId: 42, ligada: true }), { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO })
})

test('ligada que não é booleano é pedido inválido', () => {
  assert.deepEqual(lerPedidoDeOpcao({ grupoId: GRUPO, ligada: 'sim' }), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO })
  assert.deepEqual(lerPedidoDeOpcao({ grupoId: GRUPO }), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO })
})

test('entrada que não é objeto é pedido inválido', () => {
  assert.deepEqual(lerPedidoDeOpcao(null), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO })
  assert.deepEqual(lerPedidoDeOpcao('grupo'), { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO })
})
