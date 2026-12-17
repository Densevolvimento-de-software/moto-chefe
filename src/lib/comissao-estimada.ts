// Comissão estimada da forma 2 (#513): o cartão que a conciliação ainda não cobriu entra pela taxa da loja da venda (#882).
// Pura: sem banco e sem data. Quem chama lê as vendas, a cobertura da conciliação e as taxas de cada loja.
import { centavos } from './centavos'
import { liquidoDoBruto, taxaDoPagamento, type PgtoCalc, type TaxasVenda } from './preco-minimo'
import type { CoberturaPgto } from './conciliacao-status'
import { emLista, plural } from './texto'

export type EstimativaDaVenda = { desconto: number; estimada: boolean; semTaxa: string[] }
export type EstimativaDoPeriodo = { desconto: number; vendasPendentes: number; semTaxa: string[] }

// Cartão e link de pagamento, como a conciliação (PAGAMENTOS_CARTAO em conciliacao-cartao.ts). Cada um tem a sua taxa da loja (taxaDoPagamento).
const TIPOS_DE_CARTAO = ['cartao_credito', 'cartao_debito', 'link_pagamento']

const ehDebito = (p: PgtoCalc) => p.tipo === 'cartao_debito'
const ehEstimavel = (p: PgtoCalc) => ehDebito(p) || (p.parcelas ?? 0) > 0
const rotuloDaTaxa = (p: PgtoCalc) => (ehDebito(p) ? 'débito' : plural(p.parcelas ?? 0, 'parcela', 'parcelas'))

// O valor de cada pagamento de cartão que a conciliação ainda não cobriu. A cobertura vem de matchPagamentos.
export function pendentesDeCartao(pagamentos: PgtoCalc[], cobertura: Pick<CoberturaPgto, 'coberto'>[]): PgtoCalc[] {
  return pagamentos.flatMap((p, i) => {
    if (!TIPOS_DE_CARTAO.includes(p.tipo)) return []
    const falta = centavos(p.valor - (cobertura[i]?.coberto ?? 0))
    return falta > 0 ? [{ tipo: p.tipo, valor: falta, parcelas: p.parcelas }] : []
  })
}

// Desconto estimado de uma venda: o que a taxa come do valor pendente. Cartão sem parcelas não é estimado (fica cheio).
export function estimarVenda(pendentes: PgtoCalc[], taxas: TaxasVenda): EstimativaDaVenda {
  const estimaveis = pendentes.filter(ehEstimavel)
  const comTaxa = estimaveis.flatMap(p => {
    const taxa = taxaDoPagamento(p, taxas)
    return taxa === null ? [] : [{ p, taxa }]
  })
  const semTaxa = estimaveis.filter(p => taxaDoPagamento(p, taxas) === null).map(rotuloDaTaxa)
  const desconto = comTaxa.reduce((soma, { p, taxa }) => soma + (p.valor - liquidoDoBruto(p.valor, taxa)), 0)
  return { desconto: centavos(desconto), estimada: estimaveis.length > 0, semTaxa }
}

// O período inteiro: a soma dos descontos e quantas vendas ainda têm cartão estimado. Cada venda entra pelas taxas da sua loja.
export function estimarPeriodo(vendas: { pendentes: PgtoCalc[]; taxas: TaxasVenda }[]): EstimativaDoPeriodo {
  const porVenda = vendas.map(v => estimarVenda(v.pendentes, v.taxas))
  return {
    desconto: centavos(porVenda.reduce((soma, e) => soma + e.desconto, 0)),
    vendasPendentes: porVenda.filter(e => e.estimada).length,
    semTaxa: [...new Set(porVenda.flatMap(e => e.semTaxa))],
  }
}

// A nota da faixa: quantas vendas ainda não conciliaram; e, se faltou taxa cadastrada, qual parcela.
export function notaDaEstimativa(e: EstimativaDoPeriodo): string | null {
  if (e.vendasPendentes === 0) return null
  const base = `Taxa de cartão estimada em ${plural(e.vendasPendentes, 'venda ainda não conciliada', 'vendas ainda não conciliadas')}.`
  if (e.semTaxa.length === 0) return base
  return `${base} Taxa não cadastrada para ${emLista(e.semTaxa)}; essas vendas ficam pelo valor cheio.`
}
