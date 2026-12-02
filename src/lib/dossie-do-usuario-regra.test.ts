import { test } from 'node:test'
import assert from 'node:assert/strict'
import { papelDependeDaLiberacao, papelPodeVerDossie } from './dossie-do-usuario-regra'

test('admin_geral e admin_socio abrem o dossiê com a liberação desligada', () => {
  assert.equal(papelPodeVerDossie('admin_geral', false), true)
  assert.equal(papelPodeVerDossie('admin_socio', false), true)
})

test('aux_adm abre o dossiê só com a liberação ligada na loja da venda', () => {
  assert.equal(papelPodeVerDossie('aux_adm', true), true)
  assert.equal(papelPodeVerDossie('aux_adm', false), false)
})

test('vendedor e mecânico não abrem o dossiê, nem com a liberação ligada', () => {
  assert.equal(papelPodeVerDossie('vendedor', true), false)
  assert.equal(papelPodeVerDossie('mecanico', true), false)
})

test('só o aux_adm depende da liberação; admin e vendedor não', () => {
  assert.equal(papelDependeDaLiberacao('aux_adm'), true)
  assert.equal(papelDependeDaLiberacao('admin_geral'), false)
  assert.equal(papelDependeDaLiberacao('vendedor'), false)
})
