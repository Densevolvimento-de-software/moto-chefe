import test from 'node:test'
import assert from 'node:assert/strict'
import { lojasOndeVale } from './lojas-onde-vale'

test('devolve só as lojas em que o predicado vale', async () => {
  const valem = new Set(['a', 'c'])
  const onde = await lojasOndeVale(['a', 'b', 'c'], async id => valem.has(id))
  assert.deepEqual([...onde].sort(), ['a', 'c'])
})

test('consulta cada loja uma vez, mesmo quando o id se repete na lista', async () => {
  const consultadas: string[] = []
  await lojasOndeVale(['a', 'a', 'b'], async id => {
    consultadas.push(id)
    return true
  })
  assert.deepEqual(consultadas.sort(), ['a', 'b'])
})

test('lista vazia não consulta nenhuma loja', async () => {
  let consultou = false
  const onde = await lojasOndeVale([], async () => {
    consultou = true
    return true
  })
  assert.equal(onde.size, 0)
  assert.equal(consultou, false)
})
