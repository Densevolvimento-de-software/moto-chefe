// Card da meta individual do vendedor (#444): regra pura, sem banco nem data atual. Reusa a projeção da meta
// da loja (calcularProjecao), que já tem a régua de 95% e 105%. Hoje entra como dia de venda que ainda resta.
import { calcularProjecao, diasDeVendaAte, diasDeVendaNoMes, type ProjecaoMeta } from '@/lib/meta-vendas'

export type CardMeta = {
  meta: number
  vendido: number
  /** Percentual da meta já vendido (pode passar de 100). */
  percentual: number
  faltam: number
  /** Falta dividida pelos dias de venda que restam (hoje incluído). Nulo quando já bateu ou não há dia restante. */
  porDia: number | null
  diasRestantes: number
  /** Há falta e nenhum dia de venda restante: o card diz que não há mais dias. */
  semDiaRestante: boolean
  /** Nulo antes do 1º dia de venda decorrido do mês: sem aviso de ritmo (decisão do Luis, P2). */
  ritmo: ProjecaoMeta['situacao'] | null
}

/** Dias de venda do mês que ainda restam, contando hoje. Não é o necessarioPorDia da loja, que não conta hoje. */
export function diasRestantesComHoje(ano: number, mes: number, dia: number): number {
  return diasDeVendaNoMes(ano, mes) - diasDeVendaAte(ano, mes, dia - 1)
}

/** Sem meta cadastrada (ou zero) não há card. */
export function montarCardMeta(params: { meta: number | null; vendido: number; ano: number; mes: number; dia: number }): CardMeta | null {
  const { meta, vendido, ano, mes, dia } = params
  if (meta === null || meta <= 0) return null
  const projecao = calcularProjecao({ meta, vendidas: vendido, ano, mes, dia })
  const batida = projecao.situacao === 'batida'
  const restantes = diasRestantesComHoje(ano, mes, dia)
  const semDiaRestante = !batida && restantes === 0
  const algumDiaDecorrido = diasDeVendaAte(ano, mes, dia) > 0
  return {
    meta,
    vendido,
    percentual: projecao.percentualAtingido,
    faltam: projecao.faltam,
    porDia: batida || semDiaRestante ? null : projecao.faltam / restantes,
    diasRestantes: restantes,
    semDiaRestante,
    ritmo: batida ? 'batida' : algumDiaDecorrido ? projecao.situacao : null,
  }
}
