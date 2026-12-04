import test from 'node:test'
import assert from 'node:assert/strict'
import { pessoasComGrupoSemRotulo, rotularPessoas } from './usuarios-dos-grupos-visiveis'

// A mesma composição de listarUsuariosDaVisao: pessoa com grupo, depois o rótulo.
const pessoasComGrupo = (pessoas: Parameters<typeof pessoasComGrupoSemRotulo>[0], grupos: Parameters<typeof pessoasComGrupoSemRotulo>[1]) =>
  rotularPessoas(pessoasComGrupoSemRotulo(pessoas, grupos))

const sul = { id: 'gSul', nome: 'Sul' }
const centro = { id: 'gCentro', nome: 'Centro' }

const pessoa = (id: string, nome: string, grupoDaLoja: string | null, gruposAcesso: string[] = []) =>
  ({ id, nome, lojaId: grupoDaLoja ? `loja-${id}` : null, grupoDaLoja, gruposAcesso })

test('um grupo visível: o nome da pessoa sai sem o grupo', () => {
  assert.deepEqual(pessoasComGrupo([pessoa('p1', 'Ana', 'gSul')], [sul]),
    [{ id: 'p1', nome: 'Ana', lojaId: 'loja-p1', grupoId: 'gSul' }])
})

test('dois grupos visíveis: o nome leva o grupo de cada pessoa', () => {
  const linhas = pessoasComGrupo([pessoa('p1', 'Ana', 'gSul'), pessoa('p2', 'Bia', 'gCentro')], [sul, centro])
  assert.deepEqual(linhas.map(l => l.nome), ['Ana (Sul)', 'Bia (Centro)'])
})

test('pessoa de grupo fora do conjunto não entra', () => {
  assert.deepEqual(pessoasComGrupo([pessoa('p1', 'Ana', 'gOutro')], [sul, centro]), [])
})

test('pessoa com loja no conjunto aparece uma vez, no grupo da loja, mesmo com outro grupo em grupos_acesso', () => {
  const linhas = pessoasComGrupo([pessoa('p1', 'Ana', 'gSul', ['gCentro'])], [sul, centro])
  assert.deepEqual(linhas.map(l => l.grupoId), ['gSul'])
})

test('pessoa sem loja no conjunto entra pelo grupo de acesso que estiver no conjunto', () => {
  const linhas = pessoasComGrupo([pessoa('p1', 'Dan', null, ['gCentro'])], [sul, centro])
  assert.deepEqual(linhas.map(l => [l.grupoId, l.nome]), [['gCentro', 'Dan']])
})

test('dois grupos visíveis, mas só um com gente na lista: o nome sai sem o grupo, como na #470', () => {
  assert.deepEqual(pessoasComGrupo([pessoa('p1', 'Ana', 'gSul')], [sul, centro]).map(l => l.nome), ['Ana'])
})

test('sem grupos visíveis, lista vazia', () => {
  assert.deepEqual(pessoasComGrupo([pessoa('p1', 'Ana', 'gSul')], []), [])
})
