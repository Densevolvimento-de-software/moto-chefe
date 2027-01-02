import { centavos, fechaNoCentavo } from '@/lib/centavos'
import { moeda } from '@/lib/moeda'
import { ehObjeto } from '@/lib/objeto'
import { descreverPagamentos, somaPagamentos } from '@/lib/pagamentos-entrada'
import type { AlteracaoDaNota, EdicaoTributacao } from './tributacao-editada'
import { ehFormaDaNota } from './venda'

/**
 * O valor do item e os pagamentos que uma NF leva no lugar dos da venda, que não muda (#1037). Puro: a tela confere com a mesma função
 * que o servidor. Andam em par porque a nota exige que os pagamentos somem o valor: guardado só um deles, a correção da venda depois de uma
 * recusa deixaria a soma sem fechar.
 */
export type ValoresDaNota = { valor: number; pagamentos: { tipo: string; valor: number }[] }

/** O que a coluna `tributacao_editada` da NF guarda: os campos da tributação e, quando diferem da venda, os valores. */
export type EdicaoGuardada = EdicaoTributacao & { valores?: ValoresDaNota }

/** O nome de cada linha do registro do envio (`mudancasDosValores`) na tela do log. */
export const ROTULO_DOS_VALORES: Record<string, string> = { valor: 'Valor da nota', pagamentos: 'Pagamentos' }

type Leitura = { ok: true; valores: ValoresDaNota | null } | { ok: false; erro: string }

// Em centavos inteiros e sem folga: pagamento a mais a Nota Gateway lançaria como troco, calada.
export const emCentavos = (v: number) => Math.round(v * 100)
const ehValorDaNota = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && emCentavos(v) > 0 && fechaNoCentavo(v)

/** Onde os valores viajam, no pedido e na coluna da NF: junto da tributação, em `valores`. */
export const valoresDoPedido = (entrada: unknown): unknown => (ehObjeto(entrada) ? entrada.valores : undefined)

/** Lê o que veio de fora, campo a campo: só `tipo` e `valor` passam (#891). Sem pedido (nulo ou ausente), `valores` é nulo. */
export function lerValores(entrada: unknown): Leitura {
  if (entrada == null) return { ok: true, valores: null }
  if (!ehObjeto(entrada)) return { ok: false, erro: 'Valor e pagamentos da nota inválidos' }
  const { valor, pagamentos } = entrada
  if (!ehValorDaNota(valor)) return { ok: false, erro: 'O valor da nota precisa ser maior que zero, com no máximo 2 casas' }
  if (!Array.isArray(pagamentos) || !pagamentos.length) return { ok: false, erro: 'Informe ao menos uma forma de pagamento' }
  const lidos: ValoresDaNota['pagamentos'] = []
  for (const p of pagamentos) {
    if (!ehObjeto(p) || !ehFormaDaNota(p.tipo)) return { ok: false, erro: 'Forma de pagamento inválida' }
    if (!ehValorDaNota(p.valor)) return { ok: false, erro: 'Cada pagamento precisa ser maior que zero, com no máximo 2 casas' }
    lidos.push({ tipo: p.tipo, valor: centavos(p.valor) })
  }
  const soma = somaPagamentos(lidos)
  if (emCentavos(soma) !== emCentavos(valor)) return { ok: false, erro: `Os pagamentos somam ${moeda(soma)} e o valor da nota é ${moeda(valor)}` }
  return { ok: true, valores: { valor: centavos(valor), pagamentos: lidos } }
}

const formas = (pagamentos: ValoresDaNota['pagamentos']) => pagamentos.map(({ tipo, valor }) => ({ tipo, valor }))
/** As formas sem a ordem: dinheiro mais PIX é o mesmo que PIX mais dinheiro. */
const chaveDasFormas = (pagamentos: ValoresDaNota['pagamentos']) => pagamentos.map(p => `${p.tipo}:${emCentavos(p.valor)}`).sort().join()

/**
 * O que a nota leva de diferente da venda, uma linha do registro do envio por campo mudado. Lista vazia = não é edição: nada se guarda
 * nem se registra. Os pagamentos vão já escritos, sem maquininha nem parcelas, que a nota não leva.
 */
export function mudancasDosValores(venda: ValoresDaNota, nota: ValoresDaNota | null): AlteracaoDaNota[] {
  if (!nota) return []
  const mudancas: AlteracaoDaNota[] = []
  if (emCentavos(venda.valor) !== emCentavos(nota.valor)) mudancas.push({ campo: 'valor', de: String(venda.valor), para: String(nota.valor) })
  if (chaveDasFormas(venda.pagamentos) !== chaveDasFormas(nota.pagamentos)) {
    mudancas.push({ campo: 'pagamentos', de: descreverPagamentos(formas(venda.pagamentos)), para: descreverPagamentos(formas(nota.pagamentos)) })
  }
  return mudancas
}

/** Os valores só quando mudam a nota em relação à venda; iguais a ela, nulo. */
export const valoresQueMudam = (venda: ValoresDaNota, nota: ValoresDaNota | null): ValoresDaNota | null =>
  mudancasDosValores(venda, nota).length ? nota : null
