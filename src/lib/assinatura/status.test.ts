import test from 'node:test'
import assert from 'node:assert/strict'
import { aguardandoCliente } from './status'

test('pendente e visualizado esperam o cliente', () => {
  assert.equal(aguardandoCliente('pendente'), true)
  assert.equal(aguardandoCliente('visualizado'), true)
})

test('assinado, expirado, cancelado ou sem documento não esperam o cliente', () => {
  for (const status of ['assinado', 'expirado', 'cancelado', '', null, undefined]) {
    assert.equal(aguardandoCliente(status), false, String(status))
  }
})
