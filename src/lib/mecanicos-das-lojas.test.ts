import test from 'node:test'
import assert from 'node:assert/strict'
import { juntaMecanicos, mecanicosDasLojas } from './mecanicos-das-lojas'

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

test('junta os cadastrados com os atribuídos a OS, sem repetir quem está nas duas listas', () => {
  const ids = juntaMecanicos([mecanico('a', 'l1')], [{ id: 'a', nome: 'a' }, { id: 'b', nome: 'b' }]).map(m => m.id)
  assert.deepEqual(ids, ['a', 'b'])
})

test('a lista unida sai em ordem de nome', () => {
  const nomes = juntaMecanicos([{ id: 'z', nome: 'Zé', lojaId: 'l1' }], [{ id: 'a', nome: 'Ana' }]).map(m => m.nome)
  assert.deepEqual(nomes, ['Ana', 'Zé'])
})

test('quem vem repetido entre os atribuídos (um por grupo da OS) sai uma vez só', () => {
  const ids = juntaMecanicos([], [{ id: 'a', nome: 'a' }, { id: 'a', nome: 'a' }]).map(m => m.id)
  assert.deepEqual(ids, ['a'])
})
