import test from 'node:test'
import assert from 'node:assert/strict'
import { cabecalhoDasLojasImpresso, filtroDeLoja, gruposDasLojasImpressas, gruposDoCabecalhoImpresso, nomesDasLojasImpressas, rotularLojasDosGrupos } from './lojas-dos-grupos-visiveis'

const loja = (id: string, nome: string, grupoId: string, grupoNome: string) => ({ id, nome, cidade: 'X', grupoId, grupoNome, ativa: true })

test('cabeçalho da impressão: grupos e lojas separados por " · "', () => {
  assert.equal(cabecalhoDasLojasImpresso('Grupo A', ['Loja 1', 'Loja 2']), 'Grupo A · Loja 1, Loja 2')
})

test('cabeçalho da impressão: sem loja, sai só o grupo', () => {
  assert.equal(cabecalhoDasLojasImpresso('Grupo A', []), 'Grupo A')
})

test('cabeçalho da impressão: sem loja e com texto de fallback, sai o fallback', () => {
  assert.equal(cabecalhoDasLojasImpresso('Grupo A', [], 'Nenhuma loja'), 'Grupo A · Nenhuma loja')
})

test('cabeçalho da impressão: sem grupo e sem loja, sai vazio', () => {
  assert.equal(cabecalhoDasLojasImpresso('', []), '')
})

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

const lojaInativa = (id: string, nome: string, grupoId: string, grupoNome: string) => ({ ...loja(id, nome, grupoId, grupoNome), ativa: false })

test('opções do filtro: só as lojas ativas; a inativa não aparece', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes.map(o => o.id), ['l1'])
})

test('dois grupos: a opção leva o grupo no nome', () => {
  const linhas = [loja('l1', 'Loja A1', 'g1', 'A1'), loja('l2', 'Loja A2', 'g2', 'A2')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes.map(o => o.nome), ['Loja A1 (A1)', 'Loja A2 (A2)'])
})

test('sem loja na URL, "Todas as lojas" são só as ativas do escopo: a inativa não entra (decisão do Luis, 04/12)', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], []).lojaIds, ['l1'])
})

test('loja ativa do escopo na URL restringe a consulta', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l2', 'Loja B', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1']).lojaIds, ['l1'])
})

test('loja repetida na URL conta uma vez só (?loja=l1,l1 não vira dois selecionados)', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l2', 'Loja B', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1', 'l1']).escolhidas, ['l1'])
})

test('loja inativa na URL não abre: cai em "Todas as lojas", sem a inativa', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), lojaInativa('l2', 'Loja fechada', 'g1', 'A')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l2']).lojaIds, ['l1'])
})

test('loja fora do escopo, sozinha ou misturada, cai no escopo: a URL não abre outra loja', () => {
  const linhas = [loja('l1', 'Loja A', 'g1', 'A'), loja('l9', 'Loja de outra Conta', 'g9', 'Z')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1'], ['l9']).lojaIds, ['l1'])
  assert.deepEqual(filtroDeLoja(linhas, ['l1'], ['l1', 'l9']).lojaIds, ['l1'])
})

test('loja válida misturada com loja fora da lista: a URL inteira cai no padrão, a válida não filtra sozinha', () => {
  const linhas = [loja('l1', 'Loja A1', 'g1', 'A'), loja('l2', 'Loja A2', 'g1', 'A'), loja('l9', 'Loja de outra Conta', 'g9', 'Z')]
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1', 'l9']).escolhidas, [])
  assert.deepEqual(filtroDeLoja(linhas, ['l1', 'l2'], ['l1', 'l9']).lojaIds, ['l1', 'l2'])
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

test('nomes impressos: cada loja sai com o nome da tela, com o grupo quando a tela rotula com grupo', () => {
  const linhas = [loja('l1', 'Loja A1', 'g1', 'A1'), loja('l2', 'Loja A2', 'g2', 'A2')]
  const opcoes = filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes
  assert.deepEqual(nomesDasLojasImpressas(linhas, ['l1', 'l2'], opcoes), ['Loja A1 (A1)', 'Loja A2 (A2)'])
})

test('nomes impressos: o nome segue a tela, não o papel: só uma loja impressa continua com o grupo que a tela mostra', () => {
  const linhas = [loja('l1', 'Loja A1', 'g1', 'A1'), loja('l2', 'Loja A2', 'g2', 'A2')]
  const opcoes = filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes
  assert.deepEqual(nomesDasLojasImpressas(linhas, ['l1'], opcoes), ['Loja A1 (A1)'])
})

test('nomes impressos: loja que não é opção da tela (inativa, que a URL leva ao padrão) sai com o nome cru', () => {
  const linhas = [loja('l1', 'Loja A1', 'g1', 'A1'), lojaInativa('l2', 'Loja fechada', 'g2', 'A2')]
  const opcoes = filtroDeLoja(linhas, ['l1', 'l2'], []).opcoes
  assert.deepEqual(nomesDasLojasImpressas(linhas, ['l1', 'l2'], opcoes), ['Loja A1', 'Loja fechada'])
})

// O cabeçalho da impressão diz o grupo das lojas que saem no papel, não o grupo ativo (decisão do Luis, 04/12).
const lojasDeGrupos = [
  { id: 'centro', grupoId: 'sul', grupoNome: 'Sul de Minas' },
  { id: 'savassi', grupoId: 'bh', grupoNome: 'BH' },
  { id: 'norte', grupoId: 'sul', grupoNome: 'Sul de Minas' },
]

test('impressão com lojas de dois grupos: o cabeçalho traz os dois nomes, na ordem da lista', () => {
  assert.equal(gruposDasLojasImpressas(lojasDeGrupos, ['centro', 'savassi']), 'Sul de Minas, BH')
})

test('impressão só com a loja de BH: o cabeçalho traz BH', () => {
  assert.equal(gruposDasLojasImpressas(lojasDeGrupos, ['savassi']), 'BH')
})

test('duas lojas do mesmo grupo: o nome do grupo aparece uma vez', () => {
  assert.equal(gruposDasLojasImpressas(lojasDeGrupos, ['centro', 'norte']), 'Sul de Minas')
})

test('dois grupos diferentes com o mesmo nome: cada grupo aparece no cabeçalho', () => {
  const doisComMesmoNome = [
    { id: 'a', grupoId: 'g1', grupoNome: 'Sul' },
    { id: 'b', grupoId: 'g2', grupoNome: 'Sul' },
  ]
  assert.equal(gruposDasLojasImpressas(doisComMesmoNome, ['a', 'b']), 'Sul, Sul')
})

test('nenhuma loja impressa: o cabeçalho fica sem grupo', () => {
  assert.equal(gruposDasLojasImpressas(lojasDeGrupos, []), '')
})

test('cabeçalho com grupo vazio: o helper só junta o separador ao nome da loja', () => {
  assert.equal(cabecalhoDasLojasImpresso('', ['Loja 1']), ' · Loja 1')
})

test('cabeçalho do estoque sem loja escolhida: o grupo ativo e "Nenhuma loja"', () => {
  assert.equal(cabecalhoDasLojasImpresso(gruposDoCabecalhoImpresso(lojasDeGrupos, [], 'BH'), [], 'Nenhuma loja'), 'BH · Nenhuma loja')
})

test('cabeçalho do estoque com loja escolhida: o grupo é o da loja impressa, não o ativo', () => {
  assert.equal(gruposDoCabecalhoImpresso(lojasDeGrupos, ['savassi'], 'Sul de Minas'), 'BH')
})
