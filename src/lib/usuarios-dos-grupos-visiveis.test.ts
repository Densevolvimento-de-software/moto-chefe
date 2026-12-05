import test from 'node:test'
import assert from 'node:assert/strict'
import { pessoasComGrupoSemRotulo, rotularPessoas } from './usuarios-dos-grupos-visiveis'

const sul = { id: 'gSul', nome: 'Sul' }
const centro = { id: 'gCentro', nome: 'Centro' }

const pessoa = (id: string, nome: string, grupoDaLoja: string | null, gruposAcesso: string[] = []) =>
  ({ id, nome, lojaId: grupoDaLoja ? `loja-${id}` : null, grupoDaLoja, gruposAcesso })

// Linha já com o grupo, como sai de pessoasComGrupoSemRotulo: rotularPessoas só decide o rótulo.
const linhaDe = (id: string, nome: string, grupo: { id: string; nome: string }) =>
  ({ id, nome, lojaId: `loja-${id}`, grupoId: grupo.id, grupoNome: grupo.nome })

test('um grupo visível: o nome da pessoa sai sem o grupo, e a linha leva o grupo dela', () => {
  assert.deepEqual(pessoasComGrupoSemRotulo([pessoa('p1', 'Ana', 'gSul')], [sul]),
    [{ id: 'p1', nome: 'Ana', lojaId: 'loja-p1', gruposIds: ['gSul'], grupoId: 'gSul', grupoNome: 'Sul' }])
})

test('pessoa sem loja com dois grupos visíveis em grupos_acesso guarda os dois, para a escolha de loja', () => {
  const [linha] = pessoasComGrupoSemRotulo([pessoa('p1', 'Dan', null, ['gSul', 'gCentro'])], [sul, centro])
  assert.deepEqual(linha.gruposIds, ['gCentro', 'gSul'], 'na ordem de nome dos grupos, como o resto da função')
})

test('dois grupos na lista: o rótulo leva o grupo de cada pessoa', () => {
  assert.deepEqual(rotularPessoas([linhaDe('p1', 'Ana', sul), linhaDe('p2', 'Bia', centro)]).map(l => l.nome),
    ['Ana (Sul)', 'Bia (Centro)'])
})

test('pessoa de grupo fora do conjunto não entra', () => {
  assert.deepEqual(pessoasComGrupoSemRotulo([pessoa('p1', 'Ana', 'gOutro')], [sul, centro]), [])
})

test('pessoa com loja no conjunto aparece uma vez, no grupo da loja, mesmo com outro grupo em grupos_acesso', () => {
  const linhas = pessoasComGrupoSemRotulo([pessoa('p1', 'Ana', 'gSul', ['gCentro'])], [sul, centro])
  assert.deepEqual(linhas.map(l => l.grupoId), ['gSul'])
})

test('pessoa sem loja no conjunto entra pelo grupo de acesso que estiver no conjunto', () => {
  const linhas = pessoasComGrupoSemRotulo([pessoa('p1', 'Dan', null, ['gCentro'])], [sul, centro])
  assert.deepEqual(linhas.map(l => [l.grupoId, l.nome]), [['gCentro', 'Dan']])
})

test('a lista tem um grupo só: o nome sai sem o grupo', () => {
  assert.deepEqual(rotularPessoas([linhaDe('p1', 'Ana', sul)]).map(l => l.nome), ['Ana'])
})

test('sem grupos visíveis, lista vazia', () => {
  assert.deepEqual(pessoasComGrupoSemRotulo([pessoa('p1', 'Ana', 'gSul')], []), [])
})
