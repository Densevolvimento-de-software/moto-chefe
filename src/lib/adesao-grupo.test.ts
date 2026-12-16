import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisoCnpjDoGrupo, motivoBloqueioVinculo, rotuloDoGrupo } from './adesao-grupo'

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

test('opção do grupo com 1 CNPJ mostra o número com máscara', () => {
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: ['11222333000181'], ativo: true }), 'Grupo Norte (11.222.333/0001-81)')
})

test('opção do grupo com 2 ou mais CNPJs mostra só a contagem', () => {
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: ['11222333000181', '99888777000166'], ativo: true }), 'Grupo Norte (2 CNPJs)')
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: ['11222333000181', '99888777000166', '55444333000122'], ativo: true }), 'Grupo Norte (3 CNPJs)')
})

test('opção do grupo sem CNPJ diz "sem CNPJ"', () => {
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: [], ativo: true }), 'Grupo Norte (sem CNPJ)')
})

test('opção do grupo inativo leva "— inativo" no fim, em qualquer das 3 formas', () => {
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: ['11222333000181'], ativo: false }), 'Grupo Norte (11.222.333/0001-81) — inativo')
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: ['11222333000181', '99888777000166'], ativo: false }), 'Grupo Norte (2 CNPJs) — inativo')
  assert.equal(rotuloDoGrupo({ nome: 'Grupo Norte', cnpjs: [], ativo: false }), 'Grupo Norte (sem CNPJ) — inativo')
})
