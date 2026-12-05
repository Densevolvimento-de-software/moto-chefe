import test from 'node:test'
import assert from 'node:assert/strict'
import { atribuidosComGrupo, cadastradosDoFiltro, listaDeMecanicosDoFiltro, mecanicosDasLojas } from './mecanicos-das-lojas'

const mecanico = (id: string, lojaId: string | null, grupoId: string, gruposIds = [grupoId]) => ({ id, nome: id, lojaId, grupoId, gruposIds })
const pessoa = (id: string, nome: string, grupoId: string, grupoNome: string) => ({ id, nome, grupoId, grupoNome })
const escopo = [{ id: 'l1', grupoId: 'g1' }]

test('fica só quem é de uma loja do escopo', () => {
  const ids = mecanicosDasLojas([mecanico('a', 'l1', 'g1'), mecanico('b', 'l2', 'g1')], escopo).map(m => m.id)
  assert.deepEqual(ids, ['a'])
})

test('mecânico sem loja entra pelo grupo dele (grupos_acesso); o de outro grupo fica de fora', () => {
  const ids = mecanicosDasLojas([mecanico('a', null, 'g1'), mecanico('b', null, 'g2')], escopo).map(m => m.id)
  assert.deepEqual(ids, ['a'])
})

test('quem tem loja fora do escopo não entra, mesmo com o grupo do escopo', () => {
  assert.deepEqual(mecanicosDasLojas([mecanico('a', 'l2', 'g1')], escopo), [])
})

test('escopo vazio não traz ninguém', () => {
  assert.deepEqual(mecanicosDasLojas([mecanico('a', 'l1', 'g1'), mecanico('b', null, 'g1')], []), [])
})

test('mecânico sem loja com dois grupos em grupos_acesso entra com a loja de qualquer um deles escolhida', () => {
  const sem = mecanico('a', null, 'g1', ['g1', 'g2'])
  assert.deepEqual(mecanicosDasLojas([sem], [{ id: 'l2', grupoId: 'g2' }]).map(m => m.id), ['a'])
})

test('sem loja escolhida, a lista não é refiltrada pela loja do cadastro', () => {
  assert.deepEqual(cadastradosDoFiltro([mecanico('a', 'l2', 'g1')], null).map(m => m.id), ['a'])
})

test('com loja escolhida, quem tem loja fora dela fica de fora, mesmo com o grupo do escopo', () => {
  assert.deepEqual(cadastradosDoFiltro([mecanico('a', 'l2', 'g1'), mecanico('b', 'l1', 'g1')], escopo).map(m => m.id), ['b'])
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

test('quando as pessoas listadas são de mais de um grupo, cada uma sai com o próprio grupo', () => {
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

const atribuido = (id: string, grupoDaLoja: string | null, gruposAcesso: string[], grupoDaOSId: string, grupoDaOSNome: string, grupoDaLojaNome: string | null = null) =>
  ({ id, nome: id, grupoDaLoja, grupoDaLojaNome, gruposAcesso, grupoDaOSId, grupoDaOSNome })
const gruposVisiveis = [{ id: 'g1', nome: 'Grupo A' }, { id: 'g2', nome: 'Grupo B' }]

test('atribuído com loja de grupo que quem lista não vê sai com o nome desse grupo', () => {
  const [linha] = atribuidosComGrupo([atribuido('a', 'g9', [], 'g1', 'Grupo A', 'Grupo I')], gruposVisiveis)
  assert.deepEqual({ grupoId: linha.grupoId, grupoNome: linha.grupoNome }, { grupoId: 'g9', grupoNome: 'Grupo I' })
})

test('atribuído sem loja sai com o grupo de grupos_acesso, não com o da loja da OS', () => {
  const [linha] = atribuidosComGrupo([atribuido('a', null, ['g2'], 'g1', 'Grupo A')], gruposVisiveis)
  assert.deepEqual({ grupoId: linha.grupoId, grupoNome: linha.grupoNome }, { grupoId: 'g2', grupoNome: 'Grupo B' })
})

test('atribuído com loja sai com o grupo da loja, antes do grupo de grupos_acesso', () => {
  const [linha] = atribuidosComGrupo([atribuido('a', 'g1', ['g2'], 'g2', 'Grupo B')], gruposVisiveis)
  assert.equal(linha.grupoId, 'g1')
})

test('atribuído sem loja e sem grupo visível em grupos_acesso sai com o grupo da loja da OS', () => {
  const [linha] = atribuidosComGrupo([atribuido('a', null, ['g9'], 'g2', 'Grupo B')], gruposVisiveis)
  assert.equal(linha.grupoId, 'g2')
})
