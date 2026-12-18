import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conferirUrlColada, ehUrlHttps, FRASE_URL_SEM_HTTPS, FRASE_URL_VAZIA } from './url-mcp'

test('https vale em maiúscula e minúscula; http, sem esquema e só o esquema com texto antes não valem', () => {
  assert.equal(ehUrlHttps('https://mcp.invalido.test/x'), true)
  assert.equal(ehUrlHttps('HTTPS://mcp.invalido.test/x'), true)
  assert.equal(ehUrlHttps('http://mcp.invalido.test/x'), false)
  assert.equal(ehUrlHttps('mcp.invalido.test/x'), false)
  assert.equal(ehUrlHttps(' https://mcp.invalido.test/x'), false)
})

test('a URL colada perde os espaços das pontas e volta pronta', () => {
  assert.deepEqual(conferirUrlColada('  https://mcp.invalido.test/x \n'), { ok: true, url: 'https://mcp.invalido.test/x' })
})

test('vazia, só espaços e o que não é texto recusam com a frase de URL vazia', () => {
  for (const colado of ['', '   ', '\n', undefined, null, 42, {}]) {
    assert.deepEqual(conferirUrlColada(colado), { ok: false, erro: FRASE_URL_VAZIA }, String(colado))
  }
  assert.equal(FRASE_URL_VAZIA, 'Cole a URL do mcp.ai do grupo.')
})

test('texto sem https:// recusa com a frase do https', () => {
  for (const colado of ['http://mcp.invalido.test/x', 'mcp.invalido.test/x', 'ftp://mcp.invalido.test/x']) {
    assert.deepEqual(conferirUrlColada(colado), { ok: false, erro: FRASE_URL_SEM_HTTPS }, colado)
  }
  assert.equal(FRASE_URL_SEM_HTTPS, 'A URL precisa começar com https://.')
})
