import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIMITE_VIA_BYTES, decidirViaPapel, dimensoesReduzidas, megabytes } from './via-papel'

const MB = 1024 * 1024
const mb = (n: number) => Math.round(n * MB)

test('imagem até o limite vai como está', () => {
  assert.deepEqual(decidirViaPapel({ type: 'image/jpeg', size: mb(3.9) }), { acao: 'enviar' })
  assert.deepEqual(decidirViaPapel({ type: 'image/png', size: LIMITE_VIA_BYTES }), { acao: 'enviar' })
})

test('imagem acima do limite é comprimida no navegador, não recusada', () => {
  assert.deepEqual(decidirViaPapel({ type: 'image/jpeg', size: mb(5) }), { acao: 'comprimir' })
  assert.deepEqual(decidirViaPapel({ type: 'image/webp', size: LIMITE_VIA_BYTES + 1 }), { acao: 'comprimir' })
})

test('PDF até o limite vai; acima do limite é recusado com o tamanho e a orientação, sem comprimir', () => {
  assert.deepEqual(decidirViaPapel({ type: 'application/pdf', size: mb(3.9) }), { acao: 'enviar' })
  const decisao = decidirViaPapel({ type: 'application/pdf', size: mb(4.63) })
  assert.equal(decisao.acao, 'recusar')
  assert.match(decisao.acao === 'recusar' ? decisao.motivo : '', /4,7 MB, acima do limite de 4 MB/)
  assert.match(decisao.acao === 'recusar' ? decisao.motivo : '', /resolução menor ou envie as fotos separadas/)
})

test('tipo fora da lista é recusado, mesmo pequeno', () => {
  const decisao = decidirViaPapel({ type: 'image/gif', size: 1000 })
  assert.equal(decisao.acao, 'recusar')
})

test('megabytes arredonda para cima: 4 MB mais 1 byte aparece como 4,1', () => {
  assert.equal(megabytes(4 * MB + 1), '4,1')
  assert.equal(megabytes(mb(3.9)), '3,9')
})

test('dimensoesReduzidas mantém a proporção e nunca aumenta', () => {
  assert.deepEqual(dimensoesReduzidas(4000, 3000, 2048), { largura: 2048, altura: 1536 })
  assert.deepEqual(dimensoesReduzidas(800, 600, 2048), { largura: 800, altura: 600 })
})
