import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { lojasDaListaDeOS, lojasDosMecanicosDoFiltro, temFiltroDeLoja } from './os-escopo-do-filtro'

describe('temFiltroDeLoja', () => {
  test('admin tem o filtro de loja, com um grupo ou dois', () => {
    assert.equal(temFiltroDeLoja('admin_socio', 1), true)
    assert.equal(temFiltroDeLoja('admin_geral', 1), true)
  })
  test('aux_adm com grupo marcado (dois grupos) tem o filtro de loja', () => {
    assert.equal(temFiltroDeLoja('aux_adm', 2), true)
  })
  test('aux_adm de um grupo só não tem filtro de loja', () => {
    assert.equal(temFiltroDeLoja('aux_adm', 1), false)
  })
})

describe('lojasDaListaDeOS', () => {
  test('com filtro, segue a escolha do filtro', () => {
    assert.deepEqual(lojasDaListaDeOS(true, ['l2'], 'l1'), ['l2'])
  })
  test('sem filtro, fica na própria loja', () => {
    assert.deepEqual(lojasDaListaDeOS(false, [], 'l1'), ['l1'])
  })
  test('sem filtro e sem loja própria, a lista fica vazia', () => {
    assert.deepEqual(lojasDaListaDeOS(false, [], null), [])
  })
})

describe('lojasDosMecanicosDoFiltro', () => {
  test('com filtro, segue a loja escolhida', () => {
    assert.deepEqual(lojasDosMecanicosDoFiltro(true, ['l2'], ['l1', 'l2']), ['l2'])
  })
  test('sem filtro (aux_adm de um grupo só), vale o grupo inteiro', () => {
    assert.deepEqual(lojasDosMecanicosDoFiltro(false, [], ['l1', 'l2']), ['l1', 'l2'])
  })
})
