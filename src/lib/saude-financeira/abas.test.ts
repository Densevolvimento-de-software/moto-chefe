import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ABAS, abaDaUrl } from './abas'

test('as abas, na ordem da tela, com a Visão geral na frente', () => {
  assert.deepEqual(ABAS.map(a => a.id), ['visao-geral', 'comercial', 'simulador'])
})

test('a aba da URL: um id da lista vale; ausente, repetido ou desconhecido cai na primeira', () => {
  assert.equal(abaDaUrl('comercial'), 'comercial')
  assert.equal(abaDaUrl('simulador'), 'simulador')
  assert.equal(abaDaUrl('visao-geral'), 'visao-geral')
  for (const invalida of [undefined, '', 'xyz', 'Comercial', ['comercial', 'visao-geral']]) assert.equal(abaDaUrl(invalida), 'visao-geral', String(invalida))
})
