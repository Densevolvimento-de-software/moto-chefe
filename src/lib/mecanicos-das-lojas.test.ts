import test from 'node:test'
import assert from 'node:assert/strict'
import { mecanicosDasLojas } from './mecanicos-das-lojas'

const mecanico = (id: string, lojaId: string | null) => ({ id, nome: id, lojaId })

test('fica só quem é de uma loja do escopo', () => {
  const ids = mecanicosDasLojas([mecanico('a', 'l1'), mecanico('b', 'l2')], ['l1']).map(m => m.id)
  assert.deepEqual(ids, ['a'])
})

test('mecânico sem loja não entra', () => {
  assert.deepEqual(mecanicosDasLojas([mecanico('a', null)], ['l1']), [])
})

test('escopo vazio não traz ninguém', () => {
  assert.deepEqual(mecanicosDasLojas([mecanico('a', 'l1')], []), [])
})
