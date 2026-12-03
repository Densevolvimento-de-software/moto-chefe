// Comissão do painel do vendedor nas formas 1 e 2 (#512 e #516, ADR-0025). Pura: sem banco e sem data atual; quem chama passa o mês.
import { centavos } from './centavos'
import { ultimoDiaIsoDoMes } from './calendario'
import { MESES } from './fechamento'
import { somarMeses } from './mes-ano'
import { ehBaseDeMotoPropria, regraVigenteNoMes, type RegraFolha } from './folha'
import type { FormaComissao } from './comissao-forma'

export type SituacaoComissao = 'valor' | 'sem_regra' | 'por_mes'

// Mês de cálculo: o do período quando ele começa no dia 1 e fica num só mês (o padrão do painel, dia 1 até hoje).
// Senão, o período não tem comissão e o mês de referência é o de hoje.
export function mesDeReferencia(periodo: { dataInicio: string; dataFim: string }, hojeMes: string): { mes: string; dentroDoMes: boolean } {
  const mesDoInicio = periodo.dataInicio.slice(0, 7)
  const dentroDoMes = periodo.dataInicio.endsWith('-01') && periodo.dataFim.slice(0, 7) === mesDoInicio
  return { mes: dentroDoMes ? mesDoInicio : hojeMes, dentroDoMes }
}

// Percentual de moto própria vigente no mês, em pontos (1,5 = 1,5%). Soma as regras vigentes, como a Folha paga cada
// uma sobre a mesma base. Null quando não há regra, que não é zero.
export function percentualDaComissao(regras: readonly RegraFolha[], papel: string, mes: string): number | null {
  const vigentes = regras.filter(r => r.tipo === 'comissao' && ehBaseDeMotoPropria(r.base, papel) && regraVigenteNoMes(r, mes))
  if (vigentes.length === 0) return null
  const soma = vigentes.reduce((total, r) => total + (parseFloat(r.percentual) || 0), 0)
  return Math.round(soma * 1000) / 1000
}

// Os mesmos dias do mês anterior: 1 a 3/12 vira 1 a 3/11. Dia que o mês anterior não tem vira o último dele.
export function mesmoPeriodoNoMesAnterior(periodo: { dataInicio: string; dataFim: string }): { dataInicio: string; dataFim: string; mes: string } {
  const mesAnt = somarMeses(periodo.dataInicio.slice(0, 7), -1)
  const diaFim = Math.min(Number(periodo.dataFim.slice(8, 10)), Number(ultimoDiaIsoDoMes(mesAnt).slice(8, 10)))
  return {
    dataInicio: `${mesAnt}-${periodo.dataInicio.slice(8, 10)}`,
    dataFim: `${mesAnt}-${String(diaFim).padStart(2, '0')}`,
    mes: mesAnt,
  }
}

export function textoMesmoPeriodo(mes: string): string {
  return `mesmo período de ${MESES[Number(mes.slice(5, 7)) - 1].toLowerCase()}`
}

export type ResultadoComissao = { situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null }

// Regra única da comissão, para a forma 1 (base: cheio das motos) e a forma 2 (base: líquido da comissão).
// A base e o percentual do anterior são do mesmo período do mês anterior; sem regra nele, não há comissão anterior.
export function comissaoSobre(p: {
  base: number; baseAnt: number; percentual: number | null; percentualAnt: number | null; dentroDoMes: boolean
}): ResultadoComissao {
  if (!p.dentroDoMes) return { situacao: 'por_mes', comissao: null, comissaoAnt: null }
  if (p.percentual === null) return { situacao: 'sem_regra', comissao: null, comissaoAnt: null }
  return {
    situacao: 'valor',
    comissao: centavos((p.base * p.percentual) / 100),
    comissaoAnt: p.percentualAnt !== null ? centavos((p.baseAnt * p.percentualAnt) / 100) : null,
  }
}

export type ComissaoDaForma = {
  cheio: { atual: number; anterior: number }
  percentual: number | null
  /** Mês da comparação ('YYYY-MM'): os mesmos dias do mês anterior, com a regra dele. */
  mesAnterior: string; percentualAnt: number | null
  /** Base da forma no mesmo período do mês anterior: o cheio (forma 1) ou o líquido (forma 2). */
  baseMesAnt: number
  dentroDoMes: boolean
}

// Forma 2 (#512): a comissão sai do líquido da comissão (cheio menos o que a conciliação descontou). Taxas = cheio − líquido.
export function calcularComissaoForma2(p: {
  liquido: number; liquidoAnt: number; cheio: number
  percentual: number | null; percentualAnt: number | null
  dentroDoMes: boolean
}): {
  situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null; taxas: number
} {
  const taxas = centavos(p.cheio - p.liquido)
  return { ...comissaoSobre({ base: p.liquido, baseAnt: p.liquidoAnt, percentual: p.percentual, percentualAnt: p.percentualAnt, dentroDoMes: p.dentroDoMes }), taxas }
}

// Grupo com forma 1 ou 2 mostra comissão no painel; sem forma, não.
export const temComissaoNoPainel = (forma: FormaComissao): boolean => forma !== 'sem_forma'

// A comissão do painel vai para o campo da forma do grupo. Sem dados (sem o cheio do período), não há comissão.
export function comissaoDoPainelPorForma(
  forma: FormaComissao,
  dados: ComissaoDaForma | null,
): { comissaoForma1?: ComissaoDaForma; comissaoForma2?: ComissaoDaForma } {
  if (!dados || !temComissaoNoPainel(forma)) return {}
  return forma === 'forma_1' ? { comissaoForma1: dados } : { comissaoForma2: dados }
}

// Base da comparação do card: a forma 2 compara o líquido (como o card), a forma 1 o cheio. Sem forma, não há consulta.
export const opcoesDaBaseDaForma = (forma: FormaComissao): { useLiquidoValue?: boolean } | undefined =>
  forma === 'forma_2' ? { useLiquidoValue: true } : undefined
