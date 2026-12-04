// O cabeçalho da impressão diz o grupo das lojas que saem no papel, não o grupo ativo (decisão do Luis, 04/12).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gruposDasLojasImpressas } from './vendas-escopo'

const lojas = [
  { id: 'centro', grupoId: 'sul', grupoNome: 'Sul de Minas' },
  { id: 'savassi', grupoId: 'bh', grupoNome: 'BH' },
  { id: 'norte', grupoId: 'sul', grupoNome: 'Sul de Minas' },
]

test('impressão com lojas de dois grupos: o cabeçalho traz os dois nomes, na ordem da lista', () => {
  assert.equal(gruposDasLojasImpressas(lojas, ['centro', 'savassi']), 'Sul de Minas, BH')
})

test('impressão só com a loja de BH: o cabeçalho traz BH', () => {
  assert.equal(gruposDasLojasImpressas(lojas, ['savassi']), 'BH')
})

test('duas lojas do mesmo grupo: o nome do grupo aparece uma vez', () => {
  assert.equal(gruposDasLojasImpressas(lojas, ['centro', 'norte']), 'Sul de Minas')
})

test('dois grupos diferentes com o mesmo nome: cada grupo aparece no cabeçalho', () => {
  const doisComMesmoNome = [
    { id: 'a', grupoId: 'g1', grupoNome: 'Sul' },
    { id: 'b', grupoId: 'g2', grupoNome: 'Sul' },
  ]
  assert.equal(gruposDasLojasImpressas(doisComMesmoNome, ['a', 'b']), 'Sul, Sul')
})

test('nenhuma loja impressa: o cabeçalho fica sem grupo', () => {
  assert.equal(gruposDasLojasImpressas(lojas, []), '')
})
