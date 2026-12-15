import test from 'node:test'
import assert from 'node:assert/strict'
import { ehLojaCd } from './loja-cd'

test('só a loja do tipo "cd" é CD; loja comum, tipo vazio e loja inexistente não são', () => {
  assert.equal(ehLojaCd('cd'), true)
  assert.equal(ehLojaCd('loja'), false)
  assert.equal(ehLojaCd(null), false)
  assert.equal(ehLojaCd(undefined), false)
})
