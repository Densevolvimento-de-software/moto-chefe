import { test } from 'node:test'
import assert from 'node:assert/strict'
import { credencialCompleta } from './credencial-tela'

test('credencial completa é a empresa gravada: sem empresa, a NG não é chamada (#597)', () => {
  assert.equal(credencialCompleta({ empresaId: 'emp' }), true)
  assert.equal(credencialCompleta({ empresaId: null }), false)
})
