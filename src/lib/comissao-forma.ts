// Forma da comissão por grupo (#511, ADR-0025): regra pura, sem banco e sem data atual. Quem chama passa o mês.
import { ehUuid } from './uuid'
import { somarMeses } from './mes-ano'
import { MENSAGEM_GRUPO_NAO_ENCONTRADO, MENSAGEM_PEDIDO_INVALIDO } from './metas-individuais-opcao'

export const FORMAS_COMISSAO = ['sem_forma', 'forma_1', 'forma_2'] as const
export type FormaComissao = (typeof FORMAS_COMISSAO)[number]

export type LinhaDeForma = { vigenciaInicio: string; forma: FormaComissao }
export type PlanoDeTroca = { vigenciaInicio: string; de: FormaComissao; para: FormaComissao }
export type LeituraDoPedidoDeForma =
  | { ok: true; pedido: { grupoId: string; forma: FormaComissao } }
  | { ok: false; erro: string }

const ROTULOS: Record<FormaComissao, string> = {
  sem_forma: 'Sem forma',
  forma_1: 'Forma 1 (valor cheio das motos)',
  forma_2: 'Forma 2 (líquido da comissão)',
}

export const descreverForma = (forma: FormaComissao): string => ROTULOS[forma]

export const isFormaComissao = (valor: unknown): valor is FormaComissao =>
  typeof valor === 'string' && (FORMAS_COMISSAO as readonly string[]).includes(valor)

// A linha vigente é a última que começou até o mês. Sem linha, o grupo está sem forma.
export function linhaVigenteNoMes(linhas: readonly LinhaDeForma[], mes: string): LinhaDeForma | null {
  return linhas
    .filter(l => l.vigenciaInicio <= mes)
    .reduce<LinhaDeForma | null>((ultima, l) => (!ultima || l.vigenciaInicio > ultima.vigenciaInicio ? l : ultima), null)
}

export const formaVigenteNoMes = (linhas: readonly LinhaDeForma[], mes: string): FormaComissao =>
  linhaVigenteNoMes(linhas, mes)?.forma ?? 'sem_forma'

export type SituacaoDaForma = {
  atual: { forma: FormaComissao; desdeMes: string | null }
  proxima: { forma: FormaComissao; mes: string } | null
}

// Para a tela: a forma de hoje, desde quando vale, e a troca já gravada para um mês que ainda não chegou.
export function situacaoDaForma(linhas: readonly LinhaDeForma[], mes: string): SituacaoDaForma {
  const atual = linhaVigenteNoMes(linhas, mes)
  const proxima = linhas
    .filter(l => l.vigenciaInicio > mes)
    .reduce<LinhaDeForma | null>((menor, l) => (!menor || l.vigenciaInicio < menor.vigenciaInicio ? l : menor), null)
  return {
    atual: { forma: atual?.forma ?? 'sem_forma', desdeMes: atual?.vigenciaInicio ?? null },
    proxima: proxima ? { forma: proxima.forma, mes: proxima.vigenciaInicio } : null,
  }
}

// Troca de forma vale a partir do mês seguinte a hoje (quem passa `hoje` é o servidor, no fuso de Brasília).
export const mesDaVigencia = (hoje: string): string => somarMeses(hoje.slice(0, 7), 1)

// O "de" é o que já valia no mês de vigência (inclui uma troca pendente). Sem diferença, nada é gravado.
export function planejarTrocaDeForma(
  linhas: readonly LinhaDeForma[],
  vigenciaInicio: string,
  para: FormaComissao,
): PlanoDeTroca | null {
  const de = formaVigenteNoMes(linhas, vigenciaInicio)
  return de === para ? null : { vigenciaInicio, de, para }
}

// Só grupo e forma passam: vigência, conta e autor são do servidor, nunca do pedido.
export function lerPedidoDeForma(entrada: unknown): LeituraDoPedidoDeForma {
  if (typeof entrada !== 'object' || entrada === null) return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  const { grupoId, forma } = entrada as Record<string, unknown>
  if (typeof grupoId !== 'string' || !ehUuid(grupoId)) return { ok: false, erro: MENSAGEM_GRUPO_NAO_ENCONTRADO }
  if (!isFormaComissao(forma)) return { ok: false, erro: MENSAGEM_PEDIDO_INVALIDO }
  return { ok: true, pedido: { grupoId, forma } }
}
