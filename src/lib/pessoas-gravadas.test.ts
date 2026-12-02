import { test } from 'node:test'
import assert from 'node:assert/strict'
import { comPessoaGravada, comPessoasGravadas } from './pessoas-gravadas'

const opcoes = [{ id: 'a', nome: 'Ana' }, { id: 'c', nome: 'Carla' }]

test('registro antigo: pessoa gravada desativada entra na lista, com o nome gravado, em ordem de nome', () => {
  assert.deepEqual(
    comPessoaGravada(opcoes, { id: 'b', nome: 'Bia' }),
    [{ id: 'a', nome: 'Ana' }, { id: 'b', nome: 'Bia' }, { id: 'c', nome: 'Carla' }],
  )
})

test('pessoa gravada que já está na lista não se repete', () => {
  assert.deepEqual(comPessoaGravada(opcoes, { id: 'a', nome: 'Ana' }), opcoes)
})

test('registro sem pessoa gravada devolve a lista igual', () => {
  assert.deepEqual(comPessoaGravada(opcoes, { id: null, nome: null }), opcoes)
  assert.deepEqual(comPessoaGravada(opcoes, null), opcoes)
  assert.deepEqual(comPessoaGravada(opcoes, undefined), opcoes)
})

test('não altera a lista recebida', () => {
  const recebida = [...opcoes]
  comPessoaGravada(recebida, { id: 'b', nome: 'Bia' })
  assert.deepEqual(recebida, opcoes)
})

test('vários registros: cada pessoa gravada entra uma vez, sem os registros vazios', () => {
  assert.deepEqual(
    comPessoasGravadas(opcoes, [{ id: 'b', nome: 'Bia' }, null, { id: 'd', nome: 'Dani' }, { id: 'b', nome: 'Bia' }, { id: null, nome: null }]),
    [{ id: 'a', nome: 'Ana' }, { id: 'b', nome: 'Bia' }, { id: 'c', nome: 'Carla' }, { id: 'd', nome: 'Dani' }],
  )
})
