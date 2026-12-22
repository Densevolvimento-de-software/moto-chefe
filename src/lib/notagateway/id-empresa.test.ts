import { test } from 'node:test'
import assert from 'node:assert/strict'
import { idDaEmpresaNg, mesmoIdDaEmpresaNg } from './id-empresa'

const MAIUSCULAS = '6F1E2A3B-4C5D-4E6F-8A9B-0C1D2E3F4A5B'
const MINUSCULAS = '6f1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b'

test('idDaEmpresaNg: GUID devolve em minúsculas e sem espaços nas pontas', () => {
  assert.equal(idDaEmpresaNg(`  ${MAIUSCULAS}\n`), MINUSCULAS)
})

test('mesmoIdDaEmpresaNg: o mesmo GUID com caixa diferente é o mesmo id, nos dois sentidos', () => {
  assert.equal(mesmoIdDaEmpresaNg(MINUSCULAS, MAIUSCULAS), true)
  assert.equal(mesmoIdDaEmpresaNg(MAIUSCULAS, MINUSCULAS), true)
})

test('mesmoIdDaEmpresaNg: outro GUID, mesmo que só na primeira letra, é outro id', () => {
  assert.equal(mesmoIdDaEmpresaNg('7f1e2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b', MAIUSCULAS), false)
})

test('mesmoIdDaEmpresaNg: valor que não é texto nunca confere', () => {
  assert.equal(mesmoIdDaEmpresaNg(undefined, MINUSCULAS), false)
  assert.equal(mesmoIdDaEmpresaNg(12345, MINUSCULAS), false)
})

test('idDaEmpresaNg: id que não é GUID fica como digitado, só sem espaços nas pontas', () => {
  assert.equal(idDaEmpresaNg(' EmpresaTeste_01-A '), 'EmpresaTeste_01-A')
})
