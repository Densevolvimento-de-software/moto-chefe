import test from 'node:test'
import assert from 'node:assert/strict'
import { listaDeMecanicosDoFiltro, mecanicosDasLojas } from './mecanicos-das-lojas'

const mecanico = (id: string, lojaId: string | null) => ({ id, nome: id, lojaId })
const pessoa = (id: string, nome: string, grupoId: string, grupoNome: string) => ({ id, nome, grupoId, grupoNome })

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

test('junta cadastrados e atribuídos a OS, sem repetir quem está nas duas listas', () => {
  const ids = listaDeMecanicosDoFiltro([pessoa('a', 'a', 'g1', 'G1')], [pessoa('a', 'a', 'g1', 'G1'), pessoa('b', 'b', 'g1', 'G1')]).map(m => m.id)
  assert.deepEqual(ids, ['a', 'b'])
})

test('a lista sai em ordem de nome', () => {
  const nomes = listaDeMecanicosDoFiltro([pessoa('z', 'Zé', 'g1', 'G1')], [pessoa('a', 'Ana', 'g1', 'G1')]).map(m => m.nome)
  assert.deepEqual(nomes, ['Ana', 'Zé'])
})

test('entre os atribuídos repetidos, sai o grupo de menor nome, qualquer que seja a ordem da consulta', () => {
  const com = (atribuidos: ReturnType<typeof pessoa>[]) => listaDeMecanicosDoFiltro([pessoa('c', 'Bia', 'g3', 'Grupo C')], atribuidos).map(m => m.nome)
  // O id do grupo "g1" é o de nome "Grupo B": se o desempate fosse pelo id, sairia "Grupo B".
  const ordemUm = com([pessoa('a', 'Ana', 'g1', 'Grupo B'), pessoa('a', 'Ana', 'g2', 'Grupo A')])
  const ordemDois = com([pessoa('a', 'Ana', 'g2', 'Grupo A'), pessoa('a', 'Ana', 'g1', 'Grupo B')])
  assert.deepEqual(ordemUm, ['Ana (Grupo A)', 'Bia (Grupo C)'])
  assert.deepEqual(ordemDois, ordemUm)
})

test('entre os atribuídos repetidos com grupos homônimos, o id do grupo decide a linha, qualquer que seja a ordem da consulta', () => {
  const com = (atribuidos: ReturnType<typeof pessoa>[]) => listaDeMecanicosDoFiltro([pessoa('c', 'Bia', 'g1', 'Grupo A')], atribuidos).map(m => m.nome)
  const ordemUm = com([pessoa('a', 'Ana', 'g2', 'Grupo A'), pessoa('a', 'Ana', 'g1', 'Grupo A')])
  const ordemDois = com([pessoa('a', 'Ana', 'g1', 'Grupo A'), pessoa('a', 'Ana', 'g2', 'Grupo A')])
  assert.deepEqual(ordemUm, ['Ana', 'Bia'])
  assert.deepEqual(ordemDois, ordemUm)
})

test('quem está nos cadastrados e também nos atribuídos sai com a linha do cadastro', () => {
  const nomes = listaDeMecanicosDoFiltro(
    [pessoa('a', 'Ana', 'g1', 'Grupo A'), pessoa('c', 'Bia', 'g3', 'Grupo C')],
    [pessoa('a', 'Ana', 'g2', 'Grupo B')],
  ).map(m => m.nome)
  assert.deepEqual(nomes, ['Ana (Grupo A)', 'Bia (Grupo C)'])
})

test('quando as pessoas listadas são de mais de um grupo, cada uma sai com o grupo, inclusive quem é de outro grupo que o da visão', () => {
  const nomes = listaDeMecanicosDoFiltro([pessoa('a', 'Ana', 'g1', 'Grupo A')], [pessoa('b', 'Bia', 'g2', 'Grupo B')]).map(m => m.nome)
  assert.deepEqual(nomes, ['Ana (Grupo A)', 'Bia (Grupo B)'])
})

test('homônimos de grupos diferentes saem diferenciados', () => {
  const nomes = listaDeMecanicosDoFiltro([pessoa('a', 'Ana', 'g1', 'Grupo A')], [pessoa('b', 'Ana', 'g2', 'Grupo B')]).map(m => m.nome)
  assert.deepEqual(nomes, ['Ana (Grupo A)', 'Ana (Grupo B)'])
})

test('quando todas as pessoas listadas são de um grupo só, ninguém sai com o grupo', () => {
  const nomes = listaDeMecanicosDoFiltro([pessoa('a', 'Ana', 'g1', 'Grupo A')], [pessoa('b', 'Bia', 'g1', 'Grupo A')]).map(m => m.nome)
  assert.deepEqual(nomes, ['Ana', 'Bia'])
})
