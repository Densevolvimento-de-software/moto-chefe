import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PendenciaChecklist } from '@/lib/pendencias-checklist'
import { PendenciasTela } from './pendencias-tela'

const FREIOS = 'Freios em funcionamento'
const BUZINA = 'Buzina'

const PENDENCIA: PendenciaChecklist = {
  vendaId: 'venda-1', numero: 31601, dataVenda: new Date('2026-09-01T15:00:00Z'), lojaNome: 'Loja A',
  modelo: 'S3 Urban', clienteNome: 'Cliente sintético', itens: [FREIOS, BUZINA],
}

const METRICAS = { comPendencia: 1, abertas: 1, tratadas: 0 }

const html = (pendencias: PendenciaChecklist[]) =>
  renderToStaticMarkup(createElement(PendenciasTela, { metricas: METRICAS, pendencias }))

test('mostra os três quadros com os números da métrica, Tratadas em zero', () => {
  const marcado = html([PENDENCIA])
  assert.match(marcado, /Com pendência<\/dt><dd[^>]*>1<\/dd>/)
  assert.match(marcado, /Abertas<\/dt><dd[^>]*>1<\/dd>/)
  assert.match(marcado, /Tratadas<\/dt><dd[^>]*>0<\/dd>/)
})

test('mostra o texto de cada item marcado NÃO, como foi gravado, na lista e no cartão', () => {
  const marcado = html([PENDENCIA])
  assert.ok(marcado.split(FREIOS).length - 1 >= 2, 'o item deveria aparecer na tabela e no cartão')
  assert.ok(marcado.includes(BUZINA))
})

test('sem pendência mostra a frase vazia e nenhuma lista', () => {
  const marcado = html([])
  assert.ok(marcado.includes('Nenhuma venda com pendência.'))
  assert.equal(marcado.includes(FREIOS), false)
})

test('a tela não usa travessão em texto de tela', () => {
  assert.equal(html([PENDENCIA]).includes('—'), false)
})
