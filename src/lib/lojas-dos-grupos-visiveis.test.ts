import test from 'node:test'
import assert from 'node:assert/strict'
import { filtroDeLoja, gruposDasLojasImpressas, nomesDasLojasImpressas, rotularLojasDosGrupos } from './lojas-dos-grupos-visiveis'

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

test('nomes impressos: com dois grupos no papel, cada loja leva o grupo, como na tela', () => {
  const lojas = [lojaImpressa('l1', 'Loja A1', 'g1', 'A1'), lojaImpressa('l2', 'Loja A2', 'g2', 'A2')]
  assert.deepEqual(nomesDasLojasImpressas(lojas, ['l1', 'l2']), ['Loja A1 (A1)', 'Loja A2 (A2)'])
})

test('nomes impressos: o grupo conta pela lista impressa, não pelas lojas visíveis: papel com um grupo só, sem grupo no nome', () => {
  const lojas = [lojaImpressa('l1', 'Loja A1', 'g1', 'A1'), lojaImpressa('l2', 'Loja A2', 'g2', 'A2')]
  assert.deepEqual(nomesDasLojasImpressas(lojas, ['l1']), ['Loja A1'])
})

test('nomes impressos: loja inativa escolhida leva o grupo quando o papel tem dois grupos', () => {
  const lojas = [lojaImpressa('l1', 'Loja A1', 'g1', 'A1'), lojaImpressa('l2', 'Loja A2', 'g2', 'A2', false)]
  assert.deepEqual(nomesDasLojasImpressas(lojas, ['l1', 'l2']), ['Loja A1 (A1)', 'Loja A2 (A2)'])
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

const lojaInativa = (id: string, nome: string, grupoId: string, grupoNome: string) => ({ ...loja(id, nome, grupoId, grupoNome), ativa: false })

test('opções do filtro: só as lojas ativas; a inativa não aparece', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes.map(o => o.id), ['l1'])
})

test('dois grupos: a opção leva o grupo no nome', () => {
  const linhas = [loja('l1', 'Loja A1', 'g1', 'A1'), loja('l2', 'Loja A2', 'g2', 'A2')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes.map(o => o.nome), ['Loja A1 (A1)', 'Loja A2 (A2)'])
})

test('sem loja na URL, vale o escopo inteiro, inclusive a inativa ("Todas as lojas")', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], []).lojaIds, ['l1', 'l2'])
})

test('loja ativa do escopo na URL restringe a consulta', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l2', 'Loja B', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1']).lojaIds, ['l1'])
})

test('loja inativa na URL não abre: cai no escopo, que tem as inativas', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l2']).lojaIds, ['l1', 'l2'])
})

test('loja fora do escopo, sozinha ou misturada, cai no escopo: a URL não abre outra loja', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l9', 'Loja de outra Conta', 'g9', 'Z')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1'], ['l9']).lojaIds, ['l1'])
  assert.deepEqual(filtroDeLoja(linhas, ['l1'], ['l1', 'l9']).lojaIds, ['l1'])
})

test('loja ativa fora do escopo não aparece nas opções', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l9', 'Loja de outro grupo', 'g9', 'Z')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1'], []).opcoes.map(o => o.id), ['l1'])
})

test('o grupo entra no nome só quando a lista tem lojas de mais de um grupo', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l9', 'Loja de outro grupo', 'g9', 'Z')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1'], []).opcoes.map(o => o.nome), ['Loja A'])
})

test('várias lojas válidas na URL valem juntas', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l2', 'Loja B', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1', 'l2']).lojaIds, ['l1', 'l2'])
})

test('escolha inválida devolve escolhidas vazias: a tela mostra o padrão; escolha válida volta inteira', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l2']).escolhidas, [])
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1']).escolhidas, ['l1'])
})
