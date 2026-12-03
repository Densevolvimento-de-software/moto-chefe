// Simulador do vendedor: começa no valor exato do card (P3), a OTE inicial bate com a do painel, e o rótulo da comissão
// segue a regra (1,0%) ou diz "Sem regra", nunca 0,5% nem R$ 0,00 falso.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SimuladorComissaoOTE } from './simulador-comissao'

const faixas: { valorMinimoVendas: string; premiacao: string }[] = []
const faixasOTE = [
  { valorMinimoVendas: '150000', premiacao: '500' },
  { valorMinimoVendas: '180000', premiacao: '1200' },
]

test('com regra de 1,0%, o rótulo mostra 1,0% e a comissão sai do valor exato do card', () => {
  const html = renderToStaticMarkup(createElement(SimuladorComissaoOTE, {
    faixas, valorInicial: 186300, percentual: 1, fatorPremiacao: 1,
  }))
  assert.match(html, /Comissão \(1,0%\)/)
  assert.match(html, /1\.863,00/)  // 186.300 x 1%
})

test('forma 1: a OTE inicial é a do painel (líquido do mês), não a da faixa de baixo', () => {
  const html = renderToStaticMarkup(createElement(SimuladorComissaoOTE, {
    faixas: faixasOTE, valorInicial: 186300, percentual: 1, fatorPremiacao: 180000 / 186300,
  }))
  assert.match(html, /1\.200,00/)     // faixa de 180.000, como o indicador OTE do painel
  assert.doesNotMatch(html, /500,00/) // a faixa de baixo sairia com 186.000 x 180/186,3
})

test('sem regra, a comissão diz "Sem regra" e não aparece como R$ 0,00', () => {
  const html = renderToStaticMarkup(createElement(SimuladorComissaoOTE, {
    faixas, valorInicial: 186300, percentual: null, fatorPremiacao: 1,
  }))
  assert.match(html, /Sem regra/)
  assert.doesNotMatch(html, /Comissão \(/)
})

test('forma 1: o aviso da próxima faixa segue o líquido proporcional, não o valor cheio', () => {
  const html = renderToStaticMarkup(createElement(SimuladorComissaoOTE, {
    faixas: faixasOTE, valorInicial: 150000, percentual: 1, fatorPremiacao: 0.9,
  }))
  assert.match(html, /16\.666,67/)  // faltam para a faixa de 150.000 do líquido (150.000 / 0,9, menos 150.000)
  assert.match(html, /premiação para[\s\S]*?500,00/)
  assert.doesNotMatch(html, /30\.000,00/)  // o que sairia comparando o limite com o cheio
})
