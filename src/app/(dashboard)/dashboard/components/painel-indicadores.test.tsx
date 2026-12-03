// Com o card da meta (#444), a faixa do topo do vendedor sai e o card entra no lugar; os indicadores ficam.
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

test('com o card (semManchete), a faixa sai, entra o card e os indicadores continuam', () => {
  const h = renderToStaticMarkup(createElement(PainelIndicadores, {
    entrada, semManchete: true, abaixoDaManchete: createElement('p', null, 'CARD DA META'),
  }))
  assert.ok(!h.includes('Total de vendas'))
  assert.ok(!h.includes('Motos vendidas'))
  assert.ok(!h.includes('Comissão'))
  assert.ok(h.includes('CARD DA META'))
  assert.ok(h.includes('Premiação OTE'))
})
