// Regras puras do pedido de venda, sem banco: usadas pela action (servidor) e pelo
// cartão do pedido (cliente), para a tela e o servidor não divergirem de novo (#181:
// a tela mostrava "Cancelar" ao sócio e o banco recusava).
import { motivoParaNaoVender } from './estado-moto'
import { auxRespeitaALoja } from './aux-propria-loja'

const PAPEIS_QUE_CRIAM_PEDIDO = ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor']

/** Quem pode abrir pedido de venda (tela e servidor usam a mesma regra). */
export function podeCriarPedido(papel: string): boolean {
  return PAPEIS_QUE_CRIAM_PEDIDO.includes(papel)
}

export type QuemCancela = { id: string; papel: string; lojaId: string | null }
export type PedidoParaCancelar = { status: string; lojaId: string; vendedorId: string }

export function podeCancelarPedido(usuario: QuemCancela, pedido: PedidoParaCancelar): boolean {
  if (pedido.status !== 'pendente') return false
  if (usuario.papel === 'admin_geral' || usuario.papel === 'admin_socio') return true
  if (usuario.papel === 'aux_adm') return auxRespeitaALoja(usuario, pedido.lojaId)
  if (usuario.papel === 'vendedor') return usuario.id === pedido.vendedorId && usuario.lojaId === pedido.lojaId
  return false
}

/** Tipos de item do pedido de venda (#770). O check da migração 0178 repete esta lista. */
export const TIPOS_ITEM_PEDIDO = ['moto', 'brinde', 'acessorio', 'frete'] as const
export type TipoItemPedido = (typeof TIPOS_ITEM_PEDIDO)[number]

export type MotoParaPedido = { status: string; disponibilidade: string | null }

/** Motivo para não criar pedido com esta moto, ou null quando pode. */
export function motivoBloqueioCriarPedido(moto: MotoParaPedido, temTransferenciaPendente: boolean): string | null {
  const porStatus = motivoParaNaoVender(moto.status)
  if (porStatus) return porStatus
  if (moto.status === 'vendida') return 'Moto já foi vendida'
  if (moto.disponibilidade !== 'disponivel') {
    return `Moto não está disponível (${moto.disponibilidade ?? 'sem disponibilidade'})`
  }
  if (temTransferenciaPendente) return 'Moto tem transferência pendente'
  return null
}
