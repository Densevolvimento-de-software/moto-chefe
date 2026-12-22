import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cifrar, decifrar, exigirChaveMestra, lerSegredo, pacoteCifrado } from './cripto'
import { cifradoPorOutraChave } from '@/test/cifrado-por-outra-chave'

// 32 bytes em hex — o formato que CERT_MASTER_KEY tem que ter.
const CHAVE = 'a'.repeat(64)

test('o que foi cifrado volta igual', () => {
  process.env.CERT_MASTER_KEY = CHAVE
  const original = Buffer.from('conteúdo do certificado')
  assert.deepEqual(decifrar(cifrar(original)), original)
})

test('cifrar duas vezes o mesmo texto dá pacotes diferentes', () => {
  process.env.CERT_MASTER_KEY = CHAVE
  // IV aleatório por chamada: dois certificados iguais não podem produzir o
  // mesmo blob, senão o banco entrega essa informação de graça.
  assert.notEqual(cifrar('igual'), cifrar('igual'))
})

test('pacote adulterado não decifra — falha, não devolve lixo', () => {
  process.env.CERT_MASTER_KEY = CHAVE
  const pacote = cifrar('conteúdo do certificado')
  const [iv, tag, dados] = pacote.split(':')
  const corrompido = [iv, tag, Buffer.from('outra coisa').toString('base64')].join(':')
  assert.throws(() => decifrar(corrompido))
})

test('sem a chave mestra, falha na hora e com o nome da variável', () => {
  delete process.env.CERT_MASTER_KEY
  assert.throws(() => cifrar('x'), /CERT_MASTER_KEY/)
})

test('pacoteCifrado reconhece o que cifrar() gera e nada mais', () => {
  process.env.CERT_MASTER_KEY = CHAVE
  assert.equal(pacoteCifrado(cifrar('valor:com:dois-pontos')), true)
  // Valor em texto puro que por acaso tem dois ":" (ou parece JWT) não pode ser tomado por pacote.
  for (const puro of ['', 'segredo', 'a:b:c', 'eyJhbGciOi.eyJzdWIiOi.assinatura', 'aaaa:bbbb:cccc']) {
    assert.equal(pacoteCifrado(puro), false, puro)
  }
})

test('lerSegredo abre o pacote, devolve o texto puro como está e trata vazio como ausente', () => {
  process.env.CERT_MASTER_KEY = CHAVE
  assert.equal(lerSegredo(cifrar('valor:com:dois-pontos')), 'valor:com:dois-pontos')
  assert.equal(lerSegredo('texto-puro-antigo'), 'texto-puro-antigo')
  assert.equal(lerSegredo('a:b:c'), 'a:b:c')
  assert.equal(lerSegredo(null), null)
  assert.equal(lerSegredo(''), null)
})

test('lerSegredo com pacote de outra chave falha, e texto puro não precisa de chave', () => {
  process.env.CERT_MASTER_KEY = CHAVE
  const deOutraChave = cifradoPorOutraChave('segredo')
  assert.throws(() => lerSegredo(deOutraChave))
  delete process.env.CERT_MASTER_KEY
  assert.equal(lerSegredo('texto-puro-antigo'), 'texto-puro-antigo')
})

test('exigirChaveMestra falha com o nome da variável quando falta ou tem tamanho errado, e passa quando é válida', () => {
  delete process.env.CERT_MASTER_KEY
  assert.throws(() => exigirChaveMestra(), /CERT_MASTER_KEY não configurada/)
  process.env.CERT_MASTER_KEY = 'abcd'
  assert.throws(() => exigirChaveMestra(), /32 bytes/)
  process.env.CERT_MASTER_KEY = CHAVE
  assert.doesNotThrow(() => exigirChaveMestra())
})
