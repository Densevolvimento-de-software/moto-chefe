import { test } from 'node:test'
import assert from 'node:assert/strict'
import { semChave, soEnviando, type Pedido } from './pedidos-otimistas'

const PEDIDOS: Record<string, Pedido> = { a: { valor: true, enviando: true }, b: { valor: false, enviando: false } }

test('soEnviando deixa só o que ainda envia e não muda o objeto recebido', () => {
  assert.deepEqual(soEnviando(PEDIDOS), { a: { valor: true, enviando: true } })
  assert.deepEqual(Object.keys(PEDIDOS), ['a', 'b'])
  assert.deepEqual(soEnviando({}), {})
})

test('semChave tira só a chave pedida, de qualquer tipo de registro, e não muda o recebido', () => {
  assert.deepEqual(semChave(PEDIDOS, 'a'), { b: { valor: false, enviando: false } })
  assert.deepEqual(semChave({ x: 1, y: 2 }, 'z'), { x: 1, y: 2 })
  assert.deepEqual(Object.keys(PEDIDOS), ['a', 'b'])
})
