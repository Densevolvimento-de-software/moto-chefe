import test from 'node:test'
import assert from 'node:assert/strict'
import { nomeComparavel } from './pecas-nome'

test('nome com outra caixa ou espaço sobrando compara igual', () => {
  assert.equal(nomeComparavel('  Capacete   Branco Tamanho:P '), nomeComparavel('capacete branco tamanho:p'))
})

test('nome que difere só no tamanho compara diferente', () => {
  assert.notEqual(nomeComparavel('Capacete Branco Tamanho:P'), nomeComparavel('Capacete Branco Tamanho:PP'))
})
