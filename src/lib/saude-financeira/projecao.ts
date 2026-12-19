// Projeção da Saúde financeira (#977): parte da posição ao vivo do mês e estima unidades, lojas pagantes e receita mês a mês.
// Puro (sem banco, relógio nem tela): a tela só chama `projetar`. Nada aqui grava.
import { centavos } from '@/lib/centavos'
import { somarMeses } from '@/lib/mes-ano'
import type { Resumo } from './resumo'

/** A posição de hoje, lida do `Resumo` da Visão geral: o mês 0 da projeção. */
export type Partida = {
  /** 'AAAA-MM' do mês 0. */
  competencia: string
  unidades: number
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

export function partidaDoResumo({ competencia, visaoGeral: v }: Resumo): Partida {
  return {
    competencia,
    unidades: v.unidades,
    comCobranca: v.comCobranca,
    pagantesPotenciais: v.comCobranca + v.pendentesComValor,
    mrrNominal: v.mrrNominal,
    mrrPotencial: v.mrrPotencial,
  }
}
