// Tela da forma 2 (#512): o que o vendedor lê no painel, medido no DOM. Cada rótulo da faixa tem o seu valor,
// o card Comissão mostra o mesmo número, e nada de "estimada" aparece (isso é da #513).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, act } from 'react'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar } = montarDom()
after(desmontar)

const entrada = {
  kpis: { totalVendas: 3, faturamento: 90000, estoque: 0, valorEstoque: 0, transferenciasPendentes: 0, garantiasAtivas: 0, osAbertas: 0 },
  kpisAnt: { totalVendas: 0, faturamento: 0, estoque: 0, valorEstoque: 0, transferenciasPendentes: 0, garantiasAtivas: 0, osAbertas: 0 },
  papel: 'vendedor', isVendedor: true, motoMaisVendida: { modelo: 'JET', total: 2 }, conciliacaoPendentes: 0,
  faturamentoOS: { servicos: 0, pecas: 0 }, faixasOTE: [], simuladorLigado: true,
  comissaoForma2: { cheio: { atual: 100000, anterior: 0 }, percentual: 1, percentualAnt: 1, baseMesAnt: 0, mesAnterior: '2026-11', dentroDoMes: true },
}

async function montarPainel() {
  const { PainelIndicadores } = await import('./painel-indicadores')
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(PainelIndicadores, { entrada })) })
  return { container, desmontarPainel: () => act(async () => root.unmount()) }
}

// Pares rótulo → valor da faixa: a lista que começa em "Faturamento líquido" (os indicadores também usam dl).
const paresDaFaixa = (container: HTMLElement) => {
  const faixa = [...container.querySelectorAll('dl')].find(dl => dl.querySelector('dt')?.textContent === 'Faturamento líquido')
  return Object.fromEntries([...(faixa?.querySelectorAll('dt') ?? [])].map(dt => [dt.textContent, dt.nextElementSibling?.textContent]))
}

test('forma 2: a faixa mostra líquido, taxas, percentual e comissão, cada um com o seu valor', async () => {
  const { container, desmontarPainel } = await montarPainel()
  try {
    assert.deepEqual(paresDaFaixa(container), {
      'Faturamento líquido': 'R$ 90.000,00',
      'Taxas de cartão': 'R$ 10.000,00',
      'Percentual da regra': '1,0%',
      'Comissão': 'R$ 900,00',
    })
  } finally {
    await desmontarPainel()
  }
})

test('forma 2: o card Comissão, fora da faixa, mostra o mesmo valor da faixa', async () => {
  const { container, desmontarPainel } = await montarPainel()
  try {
    const rotulo = [...container.querySelectorAll('p')].find(p => p.textContent === 'Comissão' && !p.closest('dl'))
    assert.equal(rotulo?.nextElementSibling?.textContent, 'R$ 900,00')
  } finally {
    await desmontarPainel()
  }
})

test('forma 2: sem a palavra "estimada" e sem travessão na tela', async () => {
  const { container, desmontarPainel } = await montarPainel()
  try {
    const texto = container.textContent ?? ''
    assert.ok(!texto.includes('estimada'))
    assert.ok(!texto.includes('—'))
  } finally {
    await desmontarPainel()
  }
})

// Venda pendente de cartão (#513): a taxa, o líquido e a comissão saem marcados "estimada", e a nota diz quantas faltam.
const comPendente = (over: { vendasPendentes: number; semTaxa?: string[] }) => ({
  ...entrada,
  estimativaComissao: {
    atual: { desconto: 1000, vendasPendentes: over.vendasPendentes, semTaxa: over.semTaxa ?? [] },
    anterior: { desconto: 0, vendasPendentes: 0, semTaxa: [] },
  },
})

async function montarComEntrada(e: object) {
  const { PainelIndicadores } = await import('./painel-indicadores')
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(PainelIndicadores, { entrada: e as typeof entrada })) })
  return { container, desmontarPainel: () => act(async () => root.unmount()) }
}

const etiquetasEstimada = (container: HTMLElement) =>
  [...container.querySelectorAll('p')].filter(p => p.textContent === 'estimada').length

test('forma 2 com venda pendente: a faixa mostra o líquido e a comissão estimados, e a taxa vem com "estimada"', async () => {
  const { container, desmontarPainel } = await montarComEntrada(comPendente({ vendasPendentes: 1 }))
  try {
    assert.deepEqual(paresDaFaixa(container), {
      'Faturamento líquido': 'R$ 89.000,00',
      'Taxas de cartão': 'R$ 11.000,00',
      'Percentual da regra': '1,0%',
      'Comissão': 'R$ 890,00',
    })
    assert.equal(etiquetasEstimada(container), 4, 'faixa (líquido, taxas, comissão) e card Comissão')
  } finally {
    await desmontarPainel()
  }
})

test('forma 2 com venda pendente: a nota diz quantas vendas faltam conciliar, no singular para 1', async () => {
  const { container, desmontarPainel } = await montarComEntrada(comPendente({ vendasPendentes: 1 }))
  try {
    assert.ok((container.textContent ?? '').includes('Taxa de cartão estimada em 1 venda ainda não conciliada.'))
  } finally {
    await desmontarPainel()
  }
})

test('forma 2 com 2 vendas pendentes: a nota fala em plural', async () => {
  const { container, desmontarPainel } = await montarComEntrada(comPendente({ vendasPendentes: 2 }))
  try {
    assert.ok((container.textContent ?? '').includes('Taxa de cartão estimada em 2 vendas ainda não conciliadas.'))
  } finally {
    await desmontarPainel()
  }
})

test('forma 2 sem venda pendente: sem "estimada" e sem nota', async () => {
  const { container, desmontarPainel } = await montarComEntrada(comPendente({ vendasPendentes: 0 }))
  try {
    assert.equal(etiquetasEstimada(container), 0)
    assert.ok(!(container.textContent ?? '').includes('Taxa de cartão estimada'))
  } finally {
    await desmontarPainel()
  }
})

test('forma 2 com parcela sem taxa cadastrada: a nota diz a parcela e que essas vendas ficam pelo valor cheio', async () => {
  const { container, desmontarPainel } = await montarComEntrada(comPendente({ vendasPendentes: 1, semTaxa: ['13 parcelas'] }))
  try {
    assert.ok((container.textContent ?? '').includes('Taxa não cadastrada para 13 parcelas; essas vendas ficam pelo valor cheio.'))
  } finally {
    await desmontarPainel()
  }
})
