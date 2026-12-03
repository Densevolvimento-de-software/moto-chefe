// Comissão do painel do vendedor com a forma 2 (#512, ADR-0025). Pura: sem banco e sem data atual; quem chama passa o mês.
import { centavos } from './centavos'
import { regraVigenteNoMes, type RegraFolha } from './folha'

export type SituacaoComissao = 'valor' | 'sem_regra' | 'por_mes'

const ehMotoPropria = (r: RegraFolha, papel: string) => r.base === 'proprias_motos' || (r.base === 'padrao' && papel === 'vendedor')

// Mês de cálculo: o do período quando ele começa no dia 1 e fica num só mês (o padrão do painel, dia 1 até hoje).
// Senão, o período não tem comissão e o mês de referência é o de hoje.
export function mesDeReferencia(periodo: { dataInicio: string; dataFim: string }, hojeMes: string): { mes: string; dentroDoMes: boolean } {
  const mesDoInicio = periodo.dataInicio.slice(0, 7)
  const dentroDoMes = periodo.dataInicio.endsWith('-01') && periodo.dataFim.slice(0, 7) === mesDoInicio
  return { mes: dentroDoMes ? mesDoInicio : hojeMes, dentroDoMes }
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
export function calcularComissaoForma2(p: { liquido: number; liquidoAnt: number; cheio: number; percentual: number | null; dentroDoMes: boolean }): {
  situacao: SituacaoComissao; comissao: number | null; comissaoAnt: number | null; taxas: number
} {
  const taxas = centavos(p.cheio - p.liquido)
  if (!p.dentroDoMes) return { situacao: 'por_mes', comissao: null, comissaoAnt: null, taxas }
  if (p.percentual === null) return { situacao: 'sem_regra', comissao: null, comissaoAnt: null, taxas }
  return {
    situacao: 'valor',
    comissao: centavos((p.liquido * p.percentual) / 100),
    comissaoAnt: centavos((p.liquidoAnt * p.percentual) / 100),
    taxas,
  }
}
