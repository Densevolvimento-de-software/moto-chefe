import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIMITE_ANEXO_BYTES, dimensoesReduzidas, megabytes, recusaDoAnexoNoServidor, type RegraAnexo } from './anexo-upload'

const MB = 1024 * 1024
const REGRA: RegraAnexo = { tipos: ['image/jpeg', 'application/pdf'], mensagemTipo: 'tipo errado', mensagemVazio: 'vazio' }

test('megabytes arredonda para cima: 4 MB mais 1 byte aparece como 4,1', () => {
  assert.equal(megabytes(4 * MB + 1), '4,1')
  assert.equal(megabytes(Math.round(3.9 * MB)), '3,9')
})

test('dimensoesReduzidas mantém a proporção e nunca aumenta', () => {
  assert.deepEqual(dimensoesReduzidas(4000, 3000, 2048), { largura: 2048, altura: 1536 })
  assert.deepEqual(dimensoesReduzidas(800, 600, 2048), { largura: 800, altura: 600 })
})

test('recusa no servidor: vazio e tipo fora da regra vêm com a mensagem da regra', () => {
  assert.equal(recusaDoAnexoNoServidor({ type: 'image/jpeg', size: 0 }, REGRA), 'vazio')
  assert.equal(recusaDoAnexoNoServidor({ type: 'image/gif', size: 10 }, REGRA), 'tipo errado')
  assert.equal(recusaDoAnexoNoServidor({ type: 'image/jpeg', size: 10 }, REGRA), null)
})

test('recusa no servidor: acima do limite único, até o próprio limite passa', () => {
  assert.equal(recusaDoAnexoNoServidor({ type: 'image/jpeg', size: LIMITE_ANEXO_BYTES }, REGRA), null)
  assert.match(recusaDoAnexoNoServidor({ type: 'image/jpeg', size: LIMITE_ANEXO_BYTES + 1 }, REGRA) ?? '', /acima do limite de 4 MB/)
})
