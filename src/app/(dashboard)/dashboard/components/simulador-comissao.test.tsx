// Simulador do vendedor: o rótulo da comissão segue a regra (1,0%) ou diz "Sem regra", nunca 0,5% nem R$ 0,00 falso.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SimuladorComissaoOTE } from './simulador-comissao'

const faixas: { valorMinimoVendas: string; premiacao: string }[] = []

test('com regra de 1,0%, o rótulo mostra 1,0% e a comissão sai do valor inicial', () => {
  const html = renderToStaticMarkup(createElement(SimuladorComissaoOTE, {
    faixas, valorInicial: 186300, percentual: 1, fatorPremiacao: 1,
  }))
  assert.match(html, /Comissão \(1,0%\)/)
  assert.match(html, /1\.860,00/)  // 186.000 (passo de R$ 1.000) x 1%
})

test('sem regra, a comissão diz "Sem regra" e não aparece como R$ 0,00', () => {
  const html = renderToStaticMarkup(createElement(SimuladorComissaoOTE, {
    faixas, valorInicial: 186300, percentual: null, fatorPremiacao: 1,
  }))
  assert.match(html, /Sem regra/)
  assert.doesNotMatch(html, /Comissão \(/)
})
