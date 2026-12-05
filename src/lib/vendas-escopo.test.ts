import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { filtroDaLojaDeVendas, lojaIdPadraoDaLista, permitidasDaVisao } from './vendas-escopo'

const loja = (id: string, grupoId: string, ativa = true) => ({
  id,
  nome: `Loja ${id}`,
  cidade: 'X',
  grupoId,
  grupoNome: grupoId === 'gA' ? 'Grupo A' : 'Grupo I',
  ativa,
})
// Duas lojas do grupo A e uma do grupo I, como listarLojasDaVisao devolve (com as inativas).
const doisGrupos = [loja('a1', 'gA'), loja('a2', 'gA'), loja('i1', 'gI')]
const aux = (lojaId: string) => ({ papel: 'aux_adm', lojaId })

describe('lojaIdPadraoDaLista', () => {
  test('aux_adm começa na própria loja, com ou sem grupo marcado; ampliar é escolha no chip (459)', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'aux_adm', lojaId: 'a1' }), 'a1')
    assert.equal(lojaIdPadraoDaLista({ papel: 'aux_adm', lojaId: 'i1' }), 'i1')
  })
  test('sócio e admin não têm padrão: vale o escopo inteiro', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'admin_socio', lojaId: 'a1' }), null)
    assert.equal(lojaIdPadraoDaLista({ papel: 'admin_geral', lojaId: null }), null)
  })
  test('vendedor fica na própria loja', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'vendedor', lojaId: 'a2' }), 'a2')
  })
})

describe('permitidasDaVisao', () => {
  test('aux_adm vê as lojas de todos os grupos visíveis, não só o do grupo ativo (459)', () => {
    assert.deepEqual(permitidasDaVisao(aux('a1'), doisGrupos), ['a1', 'a2', 'i1'])
  })
  test('vendedor não tem visão de lojas: fica só com a própria', () => {
    assert.deepEqual(permitidasDaVisao({ papel: 'vendedor', lojaId: 'a2' }, doisGrupos), ['a2'])
  })
})

describe('filtroDaLojaDeVendas', () => {
  test('aux_adm sem URL: a lista é a própria loja; o chip lista as lojas dos dois grupos', () => {
    const f = filtroDaLojaDeVendas(aux('a1'), doisGrupos, [])
    assert.deepEqual(f.lojaIds, ['a1'])
    assert.deepEqual(f.opcoes.map(o => o.id), ['a1', 'a2', 'i1'])
  })
  test('"todas" no aux_adm: as lojas ativas dos dois grupos', () => {
    assert.deepEqual(filtroDaLojaDeVendas(aux('a1'), doisGrupos, ['todas']).lojaIds, ['a1', 'a2', 'i1'])
  })
  test('vendedor com "todas" na URL fica na própria loja, e a lista não zera', () => {
    assert.deepEqual(filtroDaLojaDeVendas({ papel: 'vendedor', lojaId: 'a2' }, [], ['todas']).lojaIds, ['a2'])
  })
  test('sócio sem URL: "Todas" são as lojas ativas; a inativa fica de fora', () => {
    const lojas = [loja('a1', 'gA'), loja('a2', 'gA', false)]
    assert.deepEqual(filtroDaLojaDeVendas({ papel: 'admin_socio', lojaId: null }, lojas, []).lojaIds, ['a1'])
  })
  test('aux_adm com a própria loja inativa: ela é o padrão e entra nas opções com o nome; "todas" deixa de fora', () => {
    const lojas = [loja('a1', 'gA', false), loja('a2', 'gA'), loja('i1', 'gI')]
    const f = filtroDaLojaDeVendas(aux('a1'), lojas, [])
    assert.deepEqual(f.lojaIds, ['a1'])
    assert.ok(f.opcoes.some(o => o.id === 'a1' && o.nome.includes('Loja a1')), 'o padrão aparece nas opções, com o nome')
    assert.deepEqual(filtroDaLojaDeVendas(aux('a1'), lojas, ['todas']).lojaIds, ['a2', 'i1'])
  })
})
