// Quem conclui (efetiva) uma venda pedida (#545). Regra pura: a tela e o servidor perguntam aqui, para não decidir de
// jeitos diferentes. A liberação do grupo e a lista de pedidos entram de fora.
import { temPermissaoDeNfSaida } from './nf-saida-vendedor'
import { ehAdminDeLojas } from './vendas-relatorio'

type Usuario = { papel: string; emiteNfSaida: boolean; lojaId: string | null }

/** Entra na ação de concluir, antes de ler o pedido: vendedor só com a permissão de NF de saída. */
export function papelPodeEfetivar(usuario: Pick<Usuario, 'papel' | 'emiteNfSaida'>): boolean {
  return ['admin_geral', 'admin_socio', 'aux_adm'].includes(usuario.papel) || temPermissaoDeNfSaida(usuario)
}

/**
 * Pode concluir este pedido? Sócio e admin geral: qualquer pedido que a consulta já trouxe (escopo da Conta).
 * aux_adm: só o da própria loja. Vendedor: o da própria loja, com a permissão e a liberação do grupo dessa loja.
 */
export function podeEfetivarPedido(usuario: Usuario, lojaDoPedido: string, liberadaNaLojaDoPedido: boolean): boolean {
  if (ehAdminDeLojas(usuario.papel)) return true
  if (usuario.lojaId !== lojaDoPedido) return false
  if (usuario.papel === 'aux_adm') return true
  return temPermissaoDeNfSaida(usuario) && liberadaNaLojaDoPedido
}

/** Ids dos pedidos pendentes que o usuário pode concluir. A tela mostra o botão só por este conjunto. */
export function pedidosEfetivaveisIds(
  usuario: Usuario,
  pedidos: readonly { id: string; lojaId: string; status: string }[],
  lojasLiberadas: ReadonlySet<string>,
): Set<string> {
  return new Set(
    pedidos
      .filter(p => p.status === 'pendente' && podeEfetivarPedido(usuario, p.lojaId, lojasLiberadas.has(p.lojaId)))
      .map(p => p.id),
  )
}
