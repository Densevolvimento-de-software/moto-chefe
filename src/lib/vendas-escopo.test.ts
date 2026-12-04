import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { escopoDeLojasVisiveis, lojaIdPadraoDaLista } from './vendas-escopo'

const lojasDeUmGrupo = [
  { id: 'a1', grupoId: 'gA' },
  { id: 'a2', grupoId: 'gA' },
]
const lojasDeDoisGrupos = [...lojasDeUmGrupo, { id: 'i1', grupoId: 'gI' }]

describe('lojaIdPadraoDaLista', () => {
  test('aux_adm de um grupo só começa na própria loja', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'aux_adm', lojaId: 'a1' }, lojasDeUmGrupo), 'a1')
  })
  test('aux_adm com lojas de dois grupos começa com todas, como a lista de OS (459)', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'aux_adm', lojaId: 'a1' }, lojasDeDoisGrupos), null)
  })
  test('sócio e admin começam com todas', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'admin_socio', lojaId: 'a1' }, lojasDeUmGrupo), null)
    assert.equal(lojaIdPadraoDaLista({ papel: 'admin_geral', lojaId: null }, lojasDeDoisGrupos), null)
  })
  test('vendedor fica na própria loja', () => {
    assert.equal(lojaIdPadraoDaLista({ papel: 'vendedor', lojaId: 'a2' }, []), 'a2')
  })
})

describe('escopoDeLojasVisiveis', () => {
  test('aux_adm vê as lojas de todos os grupos visíveis, não só o do grupo ativo (459)', () => {
    const { lojaIdsVisiveis, permitidas } = escopoDeLojasVisiveis({ papel: 'aux_adm', lojaId: 'a1' }, lojasDeDoisGrupos)
    assert.deepEqual(lojaIdsVisiveis, ['a1', 'a2', 'i1'])
    assert.deepEqual(permitidas, ['a1', 'a2', 'i1'])
  })
  test('vendedor não tem visão de lojas: fica só com a própria', () => {
    assert.deepEqual(escopoDeLojasVisiveis({ papel: 'vendedor', lojaId: 'a2' }, lojasDeDoisGrupos).permitidas, ['a2'])
  })
})
