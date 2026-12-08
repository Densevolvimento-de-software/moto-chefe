import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  arquivosDoFormData, caminhoDoComprovanteSinal, LIMITE_TOTAL_COMPROVANTES_SINAL, MAX_COMPROVANTES_SINAL, PASTA_COMPROVANTES_SINAL,
  recusaDosComprovantesSinal,
} from './comprovante-sinal'

const ok = { type: 'image/png', size: 10 }

test('sem arquivo: pede o comprovante do sinal', () => {
  assert.equal(recusaDosComprovantesSinal([]), 'Anexe o comprovante do pagamento do sinal')
})

test('mais de 5 arquivos: recusa pela quantidade', () => {
  assert.equal(MAX_COMPROVANTES_SINAL, 5)
  assert.equal(recusaDosComprovantesSinal(Array(6).fill(ok)), 'Máximo de 5 comprovantes')
})

test('arquivo de formato inválido: devolve a recusa do comprovante', () => {
  assert.equal(
    recusaDosComprovantesSinal([ok, { type: 'text/html', size: 10 }]),
    'Formato não suportado. Envie JPG, PNG, WebP ou PDF.',
  )
})

test('dois válidos: sem recusa', () => {
  assert.equal(recusaDosComprovantesSinal([ok, { type: 'application/pdf', size: 5 }]), null)
})

test('soma dos arquivos acima de 4MB: recusa pelo total; exatamente 4MB passa', () => {
  assert.equal(LIMITE_TOTAL_COMPROVANTES_SINAL, 4 * 1024 * 1024)
  const metade = { type: 'image/jpeg', size: LIMITE_TOTAL_COMPROVANTES_SINAL / 2 }
  assert.equal(recusaDosComprovantesSinal([metade, metade]), null)
  assert.equal(
    recusaDosComprovantesSinal([metade, metade, { type: 'application/pdf', size: 1 }]),
    'Os comprovantes somam mais de 4MB. Envie menos arquivos ou fotos menores.',
  )
})

test('caminho leva pasta de demandas, grupo e extensão', () => {
  assert.equal(PASTA_COMPROVANTES_SINAL, 'demandas/')
  assert.equal(caminhoDoComprovanteSinal('g1', 'application/pdf', '123-x'), 'demandas/g1/123-x.pdf')
  assert.equal(caminhoDoComprovanteSinal('g1', 'x/y', 'a'), 'demandas/g1/a.bin')
})

test('arquivosDoFormData: só File do campo file; undefined vira lista vazia', () => {
  const fd = new FormData()
  fd.append('file', new File(['a'], 'a.png', { type: 'image/png' }))
  fd.append('file', 'texto')
  fd.append('outro', new File(['b'], 'b.png', { type: 'image/png' }))
  fd.append('file', new File(['c'], 'c.pdf', { type: 'application/pdf' }))
  assert.deepEqual(arquivosDoFormData(fd).map((f) => f.name), ['a.png', 'c.pdf'])
  assert.deepEqual(arquivosDoFormData(undefined), [])
})
