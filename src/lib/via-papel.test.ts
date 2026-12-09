import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIMITE_ANEXO_BYTES, decidirAnexo } from './anexo-upload'
import { REGRA_VIA } from './via-papel'

const MB = 1024 * 1024
const mb = (n: number) => Math.round(n * MB)

test('imagem até o limite vai como está', () => {
  assert.deepEqual(decidirAnexo({ type: 'image/jpeg', size: mb(3.9) }, REGRA_VIA), { acao: 'enviar' })
  assert.deepEqual(decidirAnexo({ type: 'image/png', size: LIMITE_ANEXO_BYTES }, REGRA_VIA), { acao: 'enviar' })
})

test('imagem acima do limite é comprimida no navegador, não recusada', () => {
  assert.deepEqual(decidirAnexo({ type: 'image/jpeg', size: mb(5) }, REGRA_VIA), { acao: 'comprimir' })
  assert.deepEqual(decidirAnexo({ type: 'image/webp', size: LIMITE_ANEXO_BYTES + 1 }, REGRA_VIA), { acao: 'comprimir' })
})

test('PDF até o limite vai; acima do limite é recusado com o tamanho e a orientação, sem comprimir', () => {
  assert.deepEqual(decidirAnexo({ type: 'application/pdf', size: mb(3.9) }, REGRA_VIA), { acao: 'enviar' })
  const decisao = decidirAnexo({ type: 'application/pdf', size: mb(4.63) }, REGRA_VIA)
  assert.equal(decisao.acao, 'recusar')
  assert.match(decisao.acao === 'recusar' ? decisao.motivo : '', /4,7 MB, acima do limite de 4 MB/)
  assert.match(decisao.acao === 'recusar' ? decisao.motivo : '', /resolução menor ou envie as fotos separadas/)
})

test('tipo fora da lista é recusado, mesmo pequeno', () => {
  const decisao = decidirAnexo({ type: 'image/gif', size: 1000 }, REGRA_VIA)
  assert.equal(decisao.acao, 'recusar')
})
