import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisoCnpjDoGrupo, motivoBloqueioVinculo } from './adesao-grupo'

test('CNPJ do contrato igual a um dos CNPJs do grupo, com ou sem máscara, não avisa', () => {
  assert.equal(avisoCnpjDoGrupo('11222333000181', [{ cnpj: '11.222.333/0001-81' }]), null)
})

test('CNPJ do contrato no 2º CNPJ do grupo não avisa', () => {
  assert.equal(avisoCnpjDoGrupo('99888777000166', [{ cnpj: '11222333000181' }, { cnpj: '99888777000166' }]), null)
})

test('CNPJ do contrato fora da lista do grupo avisa', () => {
  assert.match(avisoCnpjDoGrupo('99888777000166', [{ cnpj: '11222333000181' }])!, /não é um dos CNPJs do grupo/)
})

test('adesão ainda sem CNPJ não avisa', () => {
  assert.equal(avisoCnpjDoGrupo(null, [{ cnpj: '99888777000166' }]), null)
})

test('só liga grupo com contrato assinado e adesão não recusada', () => {
  assert.equal(motivoBloqueioVinculo({ grupoId: 'g1', statusAdesao: 'dados_completos', contratoAssinado: true }), null)
  assert.match(motivoBloqueioVinculo({ grupoId: 'g1', statusAdesao: 'dados_completos', contratoAssinado: false })!, /contrato for assinado/)
  assert.match(motivoBloqueioVinculo({ grupoId: 'g1', statusAdesao: 'recusada', contratoAssinado: true })!, /recusada/)
})

test('desligar o grupo é sempre permitido', () => {
  assert.equal(motivoBloqueioVinculo({ grupoId: null, statusAdesao: 'recusada', contratoAssinado: false }), null)
})
