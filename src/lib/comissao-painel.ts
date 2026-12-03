// Comissão do painel do vendedor com a forma 2 (#512, ADR-0025). Pura: sem banco e sem data atual; quem chama passa o mês.
import { centavos } from './centavos'
import { ultimoDiaIsoDoMes } from './calendario'
import { MESES } from './fechamento'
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

// Os mesmos dias do mês anterior: 1 a 3/12 vira 1 a 3/11. Dia que o mês anterior não tem vira o último dele.
export function mesmoPeriodoNoMesAnterior(periodo: { dataInicio: string; dataFim: string }): { dataInicio: string; dataFim: string; mes: string } {
  const [ano, mes] = periodo.dataInicio.slice(0, 7).split('-').map(Number)
  const mesAnt = mes === 1 ? `${ano - 1}-12` : `${ano}-${String(mes - 1).padStart(2, '0')}`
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

// Forma 2: a comissão sai do líquido da comissão (cheio menos o que a conciliação descontou). Taxas = cheio − líquido.
// `liquidoAnt` e `percentualAnt` são do mesmo período do mês anterior (a comparação do card).
export function calcularComissaoForma2(p: {
  liquido: number; liquidoAnt: number; cheio: number
  percentual: number | null; percentualAnt: number | null
  dentroDoMes: boolean
}): {
  situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null; taxas: number
} {
  const taxas = centavos(p.cheio - p.liquido)
  if (!p.dentroDoMes) return { situacao: 'por_mes', comissao: null, comissaoAnt: null, taxas }
  if (p.percentual === null) return { situacao: 'sem_regra', comissao: null, comissaoAnt: null, taxas }
  return {
    situacao: 'valor',
    comissao: centavos((p.liquido * p.percentual) / 100),
    // Sem regra no mês de comparação, não há comissão anterior (nunca zero).
    comissaoAnt: p.percentualAnt !== null ? centavos((p.liquidoAnt * p.percentualAnt) / 100) : null,
    taxas,
  }
}
