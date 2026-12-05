import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escolhidasDaLista } from './escolha-na-lista'

test('escolhas todas na lista valem', () => {
  assert.deepEqual(escolhidasDaLista(['m1', 'm2'], ['m1', 'm2', 'm3']), ['m1', 'm2'])
})

test('uma escolha fora da lista derruba a escolha inteira (tudo ou nada)', () => {
  assert.deepEqual(escolhidasDaLista(['m1', 'de-outra-conta'], ['m1', 'm2']), [])
})

test('sem escolha, nenhuma', () => {
  assert.deepEqual(escolhidasDaLista([], ['m1']), [])
})
