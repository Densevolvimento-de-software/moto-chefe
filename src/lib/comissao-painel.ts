// Comissão do painel do vendedor com a forma 2 (#512, ADR-0025). Pura: sem banco e sem data atual; quem chama passa o mês.
import { centavos } from './centavos'
import { ehBaseDeMotoPropria, regraVigenteNoMes, type RegraFolha } from './folha'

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

// Forma 2: a comissão sai do líquido da comissão (cheio menos o que a conciliação descontou). Taxas = cheio − líquido.
export function calcularComissaoForma2(p: {
  liquido: number; liquidoAnt: number; cheio: number
  percentual: number | null; percentualAnt: number | null
  dentroDoMes: boolean; dentroDoMesAnt: boolean
}): {
  situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null; taxas: number
} {
  const taxas = centavos(p.cheio - p.liquido)
  if (!p.dentroDoMes) return { situacao: 'por_mes', comissao: null, comissaoAnt: null, taxas }
  if (p.percentual === null) return { situacao: 'sem_regra', comissao: null, comissaoAnt: null, taxas }
  return {
    situacao: 'valor',
    comissao: centavos((p.liquido * p.percentual) / 100),
    // O anterior usa a própria regra; sem período de um mês só, ou sem regra nele, não há comissão anterior (nunca zero).
    comissaoAnt: p.dentroDoMesAnt && p.percentualAnt !== null ? centavos((p.liquidoAnt * p.percentualAnt) / 100) : null,
    taxas,
  }
}
