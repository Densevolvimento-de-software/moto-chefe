// Comissão do painel do vendedor com a forma 2 (#512, ADR-0025). Pura: sem banco e sem data atual; quem chama passa o mês.
import { ultimoDiaIsoDoMes } from './calendario'
import { regraVigenteNoMes, type RegraFolha } from './folha'

export type SituacaoComissao = 'valor' | 'sem_regra' | 'por_mes'

const centavos = (v: number) => Math.round(v * 100) / 100
const ehMotoPropria = (r: RegraFolha, papel: string) => r.base === 'proprias_motos' || (r.base === 'padrao' && papel === 'vendedor')

// Mês de cálculo: o do período quando ele é um mês inteiro (como a Folha); senão, o mês de hoje.
export function mesDeReferencia(periodo: { dataInicio: string; dataFim: string }, hojeMes: string): { mes: string; mesInteiro: boolean } {
  const mesDoInicio = periodo.dataInicio.slice(0, 7)
  const mesInteiro = periodo.dataInicio.endsWith('-01') && periodo.dataFim === ultimoDiaIsoDoMes(mesDoInicio)
  return { mes: mesInteiro ? mesDoInicio : hojeMes, mesInteiro }
}

// Percentual da regra de moto própria vigente no mês, em pontos (1,5 = 1,5%). Não soma regras: se houver mais de
// uma, vale a de vigência mais recente. Null quando não há regra, que não é zero.
export function percentualDaComissao(regras: readonly RegraFolha[], papel: string, mes: string): number | null {
  const vigentes = regras.filter(r => r.tipo === 'comissao' && ehMotoPropria(r, papel) && regraVigenteNoMes(r, mes))
  const maisRecente = vigentes.reduce<RegraFolha | null>(
    (ultima, r) => (!ultima || (r.vigenciaInicio ?? '') > (ultima.vigenciaInicio ?? '') ? r : ultima),
    null,
  )
  return maisRecente ? parseFloat(maisRecente.percentual) || 0 : null
}

// Forma 2: a comissão sai do líquido da comissão (cheio menos o que a conciliação descontou). Taxas = cheio − líquido.
export function calcularComissaoForma2(p: { liquido: number; liquidoAnt: number; cheio: number; percentual: number | null; mesInteiro: boolean }): {
  situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null; taxas: number
} {
  const taxas = centavos(p.cheio - p.liquido)
  if (!p.mesInteiro) return { situacao: 'por_mes', comissao: null, comissaoAnt: null, taxas }
  if (p.percentual === null) return { situacao: 'sem_regra', comissao: null, comissaoAnt: null, taxas }
  return {
    situacao: 'valor',
    comissao: centavos((p.liquido * p.percentual) / 100),
    comissaoAnt: centavos((p.liquidoAnt * p.percentual) / 100),
    taxas,
  }
}
