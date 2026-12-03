// Tela do card da meta do vendedor (#444): o que o vendedor lê. Os números vêm da regra pura (meta-vendedor-card.ts);
// aqui confere-se só o texto e os estados (ritmo, meta batida, sem dia restante).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MetaVendedorCard } from './meta-vendedor-card'
import { montarCardMeta } from '@/lib/meta-vendedor-card'

const dez15 = { ano: 2026, mes: 12, dia: 15 }
// O R$ sai com espaço sem quebra (U+00A0); o texto da tela é o mesmo, só a comparação troca por espaço comum.
const html = (card: ReturnType<typeof montarCardMeta>) =>
  renderToStaticMarkup(createElement(MetaVendedorCard, { card: card!, rotuloMes: 'dezembro' })).replace(/\u00a0/g, ' ')

test('mostra meta, já vendi, falta, por dia com os dias de venda e o aviso de ritmo', () => {
  const h = html(montarCardMeta({ meta: 120000, vendido: 50400, ...dez15 }))
  for (const t of ['Minha meta de dezembro', 'Meta do mês', 'Já vendi', 'Falta', 'Por dia', 'R$ 120.000', 'R$ 50.400', 'R$ 69.600', 'R$ 4.640', 'em 15 dias de venda'])
    assert.ok(h.includes(t), t)
  assert.ok(h.includes('aria-valuenow="42"'))
})

test('a barra de progresso vem antes dos itens, como no protótipo aprovado', () => {
  const h = html(montarCardMeta({ meta: 120000, vendido: 50400, ...dez15 }))
  assert.ok(h.indexOf('role="progressbar"') > -1)
  assert.ok(h.indexOf('role="progressbar"') < h.indexOf('Meta do mês'))
})

test('meta batida: a célula Por dia mostra "Meta batida", não R$ 0', () => {
  const h = html(montarCardMeta({ meta: 120000, vendido: 130000, ...dez15 }))
  const porDia = h.slice(h.indexOf('Por dia'))
  assert.ok(porDia.includes('Meta batida'))
  assert.ok(!porDia.includes('R$ 0'))
})

test('sem dia de venda restante com falta: diz que não há mais dias', () => {
  const h = html(montarCardMeta({ meta: 120000, vendido: 100000, ano: 2026, mes: 5, dia: 31 }))
  assert.ok(h.includes('não há mais dias de venda no mês'))
})

test('antes do 1º dia de venda decorrido não há aviso de ritmo', () => {
  const h = html(montarCardMeta({ meta: 100000, vendido: 0, ano: 2026, mes: 11, dia: 1 }))
  assert.ok(!h.includes('do ritmo'))
  assert.ok(!h.includes('Meta batida'))
})

test('o texto da tela não tem travessão', () => {
  assert.ok(!html(montarCardMeta({ meta: 120000, vendido: 50400, ...dez15 })).includes('—'))
})
