// Projeção da Saúde financeira (#977): parte da posição ao vivo do mês e estima unidades, lojas pagantes e receita mês a mês.
// Puro (sem banco, relógio nem tela): a tela só chama `projetar`. Nada aqui grava.
import { centavos, fechaNoCentavo } from '@/lib/centavos'
import { diferencaEmMeses, somarMeses } from '@/lib/mes-ano'
import { parseNumeroBR } from '@/lib/numero-br'
import type { Resumo } from './resumo'

/** A posição de hoje, lida do `Resumo` da Visão geral: o mês 0 da projeção. */
export type Partida = {
  /** 'AAAA-MM' do mês 0. */
  competencia: string
  unidades: number
  /** Isentas, com os CDs (e quantos são CDs): só aparecem na legenda do simulador, a conta não as usa. */
  isentas: number
  cds: number
  /** Lojas que já têm cobrança gerada. */
  comCobranca: number
  /** Com cobrança mais as pendentes com valor na ficha: quem paga depois de regularizar. */
  pagantesPotenciais: number
  mrrNominal: number
  /** Valor mensal da ficha de quem paga depois de regularizar (não é pagantes × preço: cada ficha tem o seu valor). */
  mrrPotencial: number
}

export type Premissas = {
  novasPorMes: number
  mensalidade: number
  taxaAdesao: number
  isentasPct: number
  cancelamentoPct: number
}

export type PontoDaSerie = { mes: string; unidades: number; pagantes: number; mrr: number }

export type Projecao = {
  serie: PontoDaSerie[]
  final: { unidades: number; pagantes: number; mrr: number; arr: number; recorrente: number; adesoes: number; bruta: number }
}

/**
 * `horizonte` é em meses, inteiro e de 1 em diante: quem chama valida antes (`validarPremissas`) ou calcula o prazo até o alvo
 * (`horizonteAteOAlvo`). Fora disso é erro de quem chama, não um número a corrigir calado.
 */
export function projetar(partida: Partida, premissas: Premissas, horizonte: number): Projecao {
  if (!Number.isInteger(horizonte) || horizonte < 1) throw new RangeError(`Horizonte inválido: ${horizonte}`)
  const retencao = 1 - premissas.cancelamentoPct / 100
  const novasPagantes = premissas.novasPorMes * (1 - premissas.isentasPct / 100)
  let unidades = partida.unidades
  // A base que paga no mês seguinte, em lojas e em R$: a atual vale o que diz a ficha de cada uma; cada nova soma o preço da premissa.
  let base = partida.pagantesPotenciais
  let mrrBase = partida.mrrPotencial
  let pagantes = partida.comCobranca
  let mrr = partida.mrrNominal
  let recorrente = 0
  let adesoes = 0
  const serie: PontoDaSerie[] = [{ mes: partida.competencia, unidades, pagantes, mrr }]
  for (let mes = 1; mes <= horizonte; mes++) {
    pagantes = base * retencao
    mrr = mrrBase * retencao
    recorrente += mrr
    adesoes += novasPagantes * premissas.taxaAdesao
    unidades = unidades * retencao + premissas.novasPorMes
    base = pagantes + novasPagantes
    mrrBase = mrr + novasPagantes * premissas.mensalidade
    serie.push({ mes: somarMeses(partida.competencia, mes), unidades, pagantes, mrr: centavos(mrr) })
  }
  const mrrFinal = centavos(mrr)
  const recorrenteFinal = centavos(recorrente)
  const adesoesFinal = centavos(adesoes)
  return {
    serie,
    final: {
      unidades, pagantes, mrr: mrrFinal, arr: centavos(mrrFinal * 12),
      recorrente: recorrenteFinal, adesoes: adesoesFinal, bruta: centavos(recorrenteFinal + adesoesFinal),
    },
  }
}

export function partidaDoResumo({ competencia, visaoGeral: v, lojas }: Resumo): Partida {
  return {
    competencia,
    unidades: v.unidades,
    isentas: v.isentas,
    cds: lojas.cds,
    comCobranca: v.comCobranca,
    pagantesPotenciais: v.comCobranca + v.pendentesComValor,
    mrrNominal: v.mrrNominal,
    mrrPotencial: v.mrrPotencial,
  }
}

export type CampoPremissa = keyof Premissas | 'horizonte'
export type CamposEmTexto = Record<CampoPremissa, string>
export type Validacao = { ok: true; premissas: Premissas; horizonte: number } | { ok: false; invalidos: CampoPremissa[] }

/** Limites de cada campo, na ordem em que a tela os mostra. `preco` aceita no máximo dois decimais. */
// Tetos muito acima de qualquer plano real: sem eles, um número enorme estoura a conta e a tela mostra "R$ ∞".
const LIMITES: Record<CampoPremissa, { min: number; max?: number; inteiro?: boolean; preco?: boolean }> = {
  novasPorMes: { min: 0, max: 1000 },
  mensalidade: { min: 0, max: 100_000, preco: true },
  taxaAdesao: { min: 0, max: 100_000, preco: true },
  isentasPct: { min: 0, max: 100 },
  cancelamentoPct: { min: 0, max: 100 },
  horizonte: { min: 1, max: 120, inteiro: true },
}

function lerCampo(campo: CampoPremissa, texto: string): number | null {
  const valor = parseNumeroBR(texto)
  const { min, max, inteiro, preco } = LIMITES[campo]
  if (valor === null || valor < min || (max !== undefined && valor > max)) return null
  if (inteiro && !Number.isInteger(valor)) return null
  if (preco && !fechaNoCentavo(valor)) return null
  return valor
}

/** O que a pessoa digitou nos campos vira números; qualquer campo ilegível ou fora do limite é apontado e nada é calculado. */
export function validarPremissas(campos: CamposEmTexto): Validacao {
  const lidos = (Object.keys(LIMITES) as CampoPremissa[]).map(campo => ({ campo, valor: lerCampo(campo, campos[campo]) }))
  const invalidos = lidos.filter(l => l.valor === null).map(l => l.campo)
  if (invalidos.length > 0) return { ok: false, invalidos }
  const v = Object.fromEntries(lidos.map(l => [l.campo, l.valor as number])) as Record<CampoPremissa, number>
  const { horizonte, ...premissas } = v
  return { ok: true, premissas, horizonte }
}

/** Preço de tabela das lojas novas: o banco não tem preço padrão (cada loja tem a sua ficha), então vai como premissa editável. */
const MENSALIDADE_PADRAO = 399
const TAXA_PADRAO = 799

/** Os cenários terminam em dezembro de 2027 (decisão do produto), não importa o mês de hoje. */
const ALVO_DAS_PROJECOES = '2027-12'

/** Meses de `competencia` até o alvo. Em novembro de 2027 é 1; depois do alvo a conta não faz sentido e o mínimo (1) vale. */
export const horizonteAteOAlvo = (competencia: string) => Math.max(1, diferencaEmMeses(competencia, ALVO_DAS_PROJECOES))

const premissasPadrao = (novasPorMes: number): Premissas => ({
  novasPorMes, mensalidade: MENSALIDADE_PADRAO, taxaAdesao: TAXA_PADRAO, isentasPct: 0, cancelamentoPct: 0,
})

export type CenarioPadrao = { chave: 'conservador' | 'base' | 'otimista'; nome: string; premissas: Premissas }

/** Os três cenários do protótipo; a tela parte destes valores e o "Restaurar padrão" volta a eles. */
export const CENARIOS_PADRAO: readonly [CenarioPadrao, CenarioPadrao, CenarioPadrao] = [
  { chave: 'conservador', nome: 'Conservador', premissas: premissasPadrao(4) },
  { chave: 'base', nome: 'Base', premissas: premissasPadrao(6.5) },
  { chave: 'otimista', nome: 'Otimista', premissas: premissasPadrao(10.5) },
]

/** O simulador começa no cenário Base, em 12 meses. */
export const SIMULADOR_PADRAO: { premissas: Premissas; horizonte: number } = { premissas: CENARIOS_PADRAO[1].premissas, horizonte: 12 }
