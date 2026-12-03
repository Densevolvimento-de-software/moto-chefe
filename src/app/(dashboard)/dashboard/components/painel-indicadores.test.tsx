// Com o card da meta (#444), a faixa do topo do vendedor fica (cheio, motos, líquido) e o card entra logo abaixo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PainelIndicadores } from './painel-indicadores'

const kpis = { totalVendas: 3, faturamento: 90000, estoque: 0, valorEstoque: 0, transferenciasPendentes: 0, garantiasAtivas: 0, osAbertas: 0 }
const entrada = {
  kpis, kpisAnt: kpis, papel: 'vendedor', isVendedor: true, motoMaisVendida: null, conciliacaoPendentes: 0,
  faturamentoOS: { servicos: 0, pecas: 0 }, faixasOTE: [],
}

test('sem o card, o topo do vendedor mostra a faixa inteira', () => {
  const h = renderToStaticMarkup(createElement(PainelIndicadores, { entrada }))
  assert.ok(h.includes('Total de vendas'))
  assert.ok(h.includes('Comissão'))
})

test('com o card da meta, a faixa fica com cheio, motos e líquido; o card entra logo abaixo dela', () => {
  const h = renderToStaticMarkup(createElement(PainelIndicadores, {
    entrada: { ...entrada, faturamentoCheio: { atual: 110000, anterior: 0 } },
    abaixoDaManchete: createElement('p', null, 'CARD DA META'),
  }))
  assert.ok(h.includes('Faturamento líquido'))
  // Cada rótulo com o valor da própria célula (o valor é o primeiro número depois do rótulo).
  const valorDa = (rotulo: string) => h.slice(h.indexOf(`>${rotulo}</p>`)).match(/tabular-nums[^>]*>([^<]+)</)?.[1]
  assert.equal(valorDa('Faturamento'), 'R$ 110.000,00')
  assert.equal(valorDa('Faturamento líquido'), 'R$ 90.000,00')
  assert.ok(!h.includes('Total de vendas'))
  assert.ok(h.indexOf('Faturamento líquido') < h.indexOf('CARD DA META'))
  assert.ok(h.includes('Premiação OTE'))
})

test('forma 2: a faixa da comissão aparece com a conta, sem a etiqueta "estimada" e sem travessão', () => {
  const h = renderToStaticMarkup(createElement(PainelIndicadores, {
    entrada: {
      ...entrada, motoMaisVendida: { modelo: 'JET', total: 2 },
      comissaoForma2: { cheio: { atual: 100000, anterior: 0 }, percentual: 1, mesInteiro: true },
    },
  }))
  assert.ok(h.includes('Taxas de cartão'))
  assert.ok(h.includes('Percentual da regra'))
  assert.ok(h.includes('R$ 900,00'))
  assert.ok(!h.includes('estimada'))
  assert.ok(!h.includes('—'))
})
