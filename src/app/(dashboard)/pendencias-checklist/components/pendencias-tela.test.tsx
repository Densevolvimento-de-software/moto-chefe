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
const SEM_MODELO: PendenciaChecklist = { ...PENDENCIA, vendaId: 'venda-2', numero: 31602, modelo: null }

const METRICAS = { comPendencia: 1, abertas: 1, tratadas: 0 }

const html = (pendencias: PendenciaChecklist[]) =>
  renderToStaticMarkup(createElement(PendenciasTela, { metricas: METRICAS, pendencias }))

test('mostra os três quadros com os números da métrica, Tratadas em zero', () => {
  const marcado = html([PENDENCIA])
  assert.match(marcado, /Com pendência<\/p><p[^>]*>1<\/p>/)
  assert.match(marcado, /Abertas<\/p><p[^>]*>1<\/p>/)
  assert.match(marcado, /Tratadas<\/p><p[^>]*>0<\/p>/)
})

test('no celular os três quadros ficam lado a lado numa grade, sem faixa que rola', () => {
  const marcado = html([PENDENCIA])
  assert.match(marcado, /<div class="grid grid-cols-3[^"]*">/)
  assert.equal(marcado.includes('min-w-40'), false)
})

test('o texto do topo diz de que data a regra conta, como no protótipo', () => {
  assert.ok(html([PENDENCIA]).includes('Conta desde 12/08/2026, pela data da venda.'))
})

test('a lista tem o cabeçalho "Abertas" com a quantidade, também vazia', () => {
  assert.ok(html([PENDENCIA]).includes('Abertas (1)'))
  assert.ok(html([]).includes('Abertas (0)'))
})

test('mostra o texto de cada item marcado NÃO, como foi gravado, na lista e no cartão', () => {
  const marcado = html([PENDENCIA])
  assert.ok(marcado.split(FREIOS).length - 1 >= 2, 'o item deveria aparecer na tabela e no cartão')
  assert.ok(marcado.includes(BUZINA))
})

test('item que saiu da checklist atual aparece com o texto que foi gravado', () => {
  const retirado = 'Item retirado da checklist'
  assert.ok(html([{ ...PENDENCIA, itens: [retirado] }]).includes(retirado))
})

test('venda sem modelo mostra o aviso, não um espaço vazio', () => {
  assert.ok(html([SEM_MODELO]).includes('Modelo não informado'))
})

test('sem pendência mostra a frase vazia e nenhuma lista', () => {
  const marcado = html([])
  assert.ok(marcado.includes('Nenhuma venda com pendência.'))
  assert.equal(marcado.includes(FREIOS), false)
})

test('a tela não usa travessão em texto de tela', () => {
  assert.equal(html([PENDENCIA, SEM_MODELO]).includes('—'), false)
})
