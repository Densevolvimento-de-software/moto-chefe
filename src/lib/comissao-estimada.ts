// Comissão estimada da forma 2 (#513): o cartão que a conciliação ainda não cobriu entra pela taxa do grupo.
// Pura: sem banco e sem data. Quem chama lê as vendas, a cobertura da conciliação e as taxas do grupo.
import { centavos } from './centavos'
import { liquidoDoBruto, type TaxasVenda } from './preco-minimo'
import { plural } from './texto'

export type PagamentoDaVenda = { tipo: string; valor: number; parcelas?: number }
export type CoberturaDoPagamento = { coberto: number }
export type PendenteDeCartao = { tipo: string; valor: number; parcelas?: number }
export type EstimativaDaVenda = { desconto: number; estimada: boolean; semTaxa: string[] }
export type EstimativaDoPeriodo = { desconto: number; vendasPendentes: number; semTaxa: string[] }

// Só cartão com taxa na tabela da Precificação do grupo. Link de pagamento tem taxa própria (taxasLink) e fica de fora.
const TIPOS_DE_CARTAO = ['cartao_credito', 'cartao_debito']

const ehDebito = (p: PendenteDeCartao) => p.tipo === 'cartao_debito'
const ehEstimavel = (p: PendenteDeCartao) => ehDebito(p) || (p.parcelas ?? 0) > 0
const rotuloDaTaxa = (p: PendenteDeCartao) => (ehDebito(p) ? 'débito' : `${p.parcelas}x`)

// Taxa em fração; null quando o grupo não cadastrou a chave (≠ 0, que é taxa de 0%).
function taxaDoPendente(p: PendenteDeCartao, taxas: TaxasVenda): number | null {
  const taxa = ehDebito(p) ? taxas.taxasDebito['1'] : taxas.taxasCartao[String(p.parcelas)]
  return taxa === undefined ? null : taxa
}

// O valor de cada pagamento de cartão que a conciliação ainda não cobriu. A cobertura vem de matchPagamentos.
export function pendentesDeCartao(pagamentos: PagamentoDaVenda[], cobertura: CoberturaDoPagamento[]): PendenteDeCartao[] {
  return pagamentos.flatMap((p, i) => {
    if (!TIPOS_DE_CARTAO.includes(p.tipo)) return []
    const falta = centavos(p.valor - (cobertura[i]?.coberto ?? 0))
    return falta > 0 ? [{ tipo: p.tipo, valor: falta, parcelas: p.parcelas }] : []
  })
}

// Desconto estimado de uma venda: o que a taxa come do valor pendente. Cartão sem parcelas não é estimado (fica cheio).
export function estimarVenda(pendentes: PendenteDeCartao[], taxas: TaxasVenda): EstimativaDaVenda {
  const estimaveis = pendentes.filter(ehEstimavel)
  const comTaxa = estimaveis.flatMap(p => {
    const taxa = taxaDoPendente(p, taxas)
    return taxa === null ? [] : [{ p, taxa }]
  })
  const semTaxa = estimaveis.filter(p => taxaDoPendente(p, taxas) === null).map(rotuloDaTaxa)
  const desconto = comTaxa.reduce((soma, { p, taxa }) => soma + (p.valor - liquidoDoBruto(p.valor, taxa)), 0)
  return { desconto: centavos(desconto), estimada: estimaveis.length > 0, semTaxa }
}

// O período inteiro: a soma dos descontos e quantas vendas ainda têm cartão estimado.
export function estimarPeriodo(pendentesPorVenda: PendenteDeCartao[][], taxas: TaxasVenda): EstimativaDoPeriodo {
  const porVenda = pendentesPorVenda.map(p => estimarVenda(p, taxas))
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
  return `${base} Taxa não cadastrada para ${e.semTaxa.join(', ')}.`
}
