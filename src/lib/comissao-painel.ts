// Comissão do painel do vendedor nas formas 1 e 2 (#512 e #516, ADR-0025). Pura: sem banco e sem data atual; quem chama passa o mês.
import { centavos } from './centavos'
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

export type ResultadoComissao = { situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null }

// Comissão sobre uma base em reais: forma 1 usa o cheio das motos, forma 2 usa o líquido da comissão. Mesma regra.
// O anterior usa a própria regra; sem período de um mês só, ou sem regra nele, não há comissão anterior (nunca zero).
export function comissaoSobre(p: {
  base: number; baseAnt: number; percentual: number | null; percentualAnt: number | null
  dentroDoMes: boolean; dentroDoMesAnt: boolean
}): ResultadoComissao {
  if (!p.dentroDoMes) return { situacao: 'por_mes', comissao: null, comissaoAnt: null }
  if (p.percentual === null) return { situacao: 'sem_regra', comissao: null, comissaoAnt: null }
  return {
    situacao: 'valor',
    comissao: centavos((p.base * p.percentual) / 100),
    comissaoAnt: p.dentroDoMesAnt && p.percentualAnt !== null ? centavos((p.baseAnt * p.percentualAnt) / 100) : null,
  }
}

// Forma 2: a comissão sai do líquido da comissão (cheio menos o que a conciliação descontou). Taxas = cheio − líquido.
export function calcularComissaoForma2(p: {
  liquido: number; liquidoAnt: number; cheio: number
  percentual: number | null; percentualAnt: number | null
  dentroDoMes: boolean; dentroDoMesAnt: boolean
}): {
  situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null; taxas: number
} {
  const taxas = centavos(p.cheio - p.liquido)
  return {
    ...comissaoSobre({
      base: p.liquido, baseAnt: p.liquidoAnt, percentual: p.percentual, percentualAnt: p.percentualAnt,
      dentroDoMes: p.dentroDoMes, dentroDoMesAnt: p.dentroDoMesAnt,
    }),
    taxas,
  }
}

export type ComissaoDoPainel = {
  cheio: { atual: number; anterior: number }
  percentual: number | null; percentualAnt: number | null
  dentroDoMes: boolean; dentroDoMesAnt: boolean
}

// Grupo com forma 1 ou 2 mostra comissão no painel; sem forma, não.
export const temComissaoNoPainel = (forma: FormaComissao): boolean => forma !== 'sem_forma'

// A comissão do painel vai para o campo da forma do grupo, e só quando há o cheio do período.
export function comissaoDoPainelPorForma(
  forma: FormaComissao,
  dados: Omit<ComissaoDoPainel, 'cheio'> & { cheio: { atual: number; anterior: number } | null },
): { comissaoForma1?: ComissaoDoPainel; comissaoForma2?: ComissaoDoPainel } {
  if (!dados.cheio || !temComissaoNoPainel(forma)) return {}
  const comissao = {
    cheio: dados.cheio, percentual: dados.percentual, percentualAnt: dados.percentualAnt,
    dentroDoMes: dados.dentroDoMes, dentroDoMesAnt: dados.dentroDoMesAnt,
  }
  return forma === 'forma_1' ? { comissaoForma1: comissao } : { comissaoForma2: comissao }
}
