import test from 'node:test'
import assert from 'node:assert/strict'
import { gruposDasLojasImpressas, nomesDasLojasImpressas, rotularLojasDosGrupos } from './lojas-dos-grupos-visiveis'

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

const lojaImpressa = (id: string, nome: string, grupoId: string, grupoNome: string, ativa = true) => ({ id, nome, grupoId, grupoNome, ativa })

test('nomes impressos: com dois grupos, cada loja leva o grupo, como na tela', () => {
  const lojas = [lojaImpressa('l1', 'Loja A1', 'g1', 'A1'), lojaImpressa('l2', 'Loja A2', 'g2', 'A2')]
  assert.deepEqual(nomesDasLojasImpressas(lojas, ['l1', 'l2']), ['Loja A1 (A1)', 'Loja A2 (A2)'])
})

test('nomes impressos: loja inativa (entra pela URL) sai com o nome cru, porque a tela só rotula as ativas', () => {
  const lojas = [lojaImpressa('l1', 'Loja A1', 'g1', 'A1'), lojaImpressa('l2', 'Loja A2', 'g2', 'A2', false)]
  assert.deepEqual(nomesDasLojasImpressas(lojas, ['l1', 'l2']), ['Loja A1', 'Loja A2'])
})

test('grupos impressos: o cabeçalho traz os dois nomes, na ordem da lista', () => {
  const lojas = [lojaImpressa('c', 'Centro', 'sul', 'Sul de Minas'), lojaImpressa('s', 'Savassi', 'bh', 'BH'), lojaImpressa('n', 'Norte', 'sul', 'Sul de Minas')]
  assert.equal(gruposDasLojasImpressas(lojas, ['c', 's']), 'Sul de Minas, BH')
  assert.equal(gruposDasLojasImpressas(lojas, ['s']), 'BH')
  assert.equal(gruposDasLojasImpressas(lojas, ['c', 'n']), 'Sul de Minas')
  assert.equal(gruposDasLojasImpressas(lojas, []), '')
})

test('grupos impressos: dois grupos diferentes com o mesmo nome aparecem os dois', () => {
  const doisComMesmoNome = [lojaImpressa('a', 'Loja', 'g1', 'Sul'), lojaImpressa('b', 'Loja', 'g2', 'Sul')]
  assert.equal(gruposDasLojasImpressas(doisComMesmoNome, ['a', 'b']), 'Sul, Sul')
})
