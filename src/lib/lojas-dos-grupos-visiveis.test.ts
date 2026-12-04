import test from 'node:test'
import assert from 'node:assert/strict'
import { rotularLojasDosGrupos } from './lojas-dos-grupos-visiveis'

const loja = (id: string, nome: string, grupoId: string, grupoNome: string) => ({ id, nome, cidade: 'X', grupoId, grupoNome, ativa: true })

test('um grupo só: o nome da loja sai sem o grupo', () => {
  assert.deepEqual(rotularLojasDosGrupos([loja('l1', 'Loja B', 'gB', 'B')]), [{ id: 'l1', grupoId: 'gB', nome: 'Loja B' }])
})

test('dois grupos: o nome da loja leva o grupo', () => {
  const rotuladas = rotularLojasDosGrupos([loja('l1', 'Loja A1', 'g1', 'A1'), loja('l2', 'Loja A2', 'g2', 'A2')])
  assert.deepEqual(rotuladas.map(l => l.nome), ['Loja A1 (A1)', 'Loja A2 (A2)'])
})

test('dois grupos de mesmo nome: o nome da loja leva o grupo, porque são grupos diferentes', () => {
  const rotuladas = rotularLojasDosGrupos([loja('l1', 'Loja Centro', 'g1', 'Sul'), loja('l2', 'Loja Norte', 'g2', 'Sul')])
  assert.deepEqual(rotuladas.map(l => l.nome), ['Loja Centro (Sul)', 'Loja Norte (Sul)'])
})

test('lista vazia devolve lista vazia', () => {
  assert.deepEqual(rotularLojasDosGrupos([]), [])
})
