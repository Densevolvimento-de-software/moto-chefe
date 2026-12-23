import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LIMITE_ANEXO_BYTES } from './anexo-upload'
import { caminhoDoComprovanteCaixa, recusaDoComprovante } from './comprovante-caixa'

test('caminho do comprovante leva o grupo e a extensão do tipo', () => {
  assert.equal(caminhoDoComprovanteCaixa('g1', 'application/pdf', 'abc'), 'caixa/g1/abc.pdf')
  assert.equal(caminhoDoComprovanteCaixa('g1', 'image/jpeg', 'abc'), 'caixa/g1/abc.jpg')
})

test('comprovante: aceita imagem e PDF até o limite de 4 MB; recusa vazio, outro formato e acima do limite', () => {
  assert.equal(recusaDoComprovante({ type: 'image/png', size: 10 }), null)
  assert.equal(recusaDoComprovante({ type: 'image/png', size: 0 }), 'Arquivo não enviado')
  assert.equal(recusaDoComprovante({ type: 'text/plain', size: 10 }), 'Formato não suportado. Envie JPG, PNG, WebP ou PDF.')
  assert.equal(recusaDoComprovante({ type: 'image/jpeg', size: LIMITE_ANEXO_BYTES }), null)
  assert.match(recusaDoComprovante({ type: 'image/jpeg', size: LIMITE_ANEXO_BYTES + 1 }) ?? '', /acima do limite de 4 MB/)
  assert.match(recusaDoComprovante({ type: 'application/pdf', size: 11 * 1024 * 1024 }) ?? '', /acima do limite de 4 MB/)
})
