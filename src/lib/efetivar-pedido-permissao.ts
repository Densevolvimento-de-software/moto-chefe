// Quem conclui (efetiva) uma venda pedida (#545). Regra pura: a tela e o servidor perguntam aqui, para não decidir de
// jeitos diferentes. A lista de pedidos entra de fora.
import { PAPEIS_QUE_CANCELAM_VENDA } from './cancelar-venda'
import { temPermissaoDeNfSaida } from './nf-saida-vendedor'

type Usuario = { papel: string; emiteNfSaida: boolean; lojaId: string | null }

// Quem opera a venda: os papéis que cancelam (cancelar-venda.ts). Nome de conceito: concluir não é cancelar.
const PAPEIS_QUE_OPERAM_VENDA = PAPEIS_QUE_CANCELAM_VENDA

/** Entra na ação de concluir, antes de ler o pedido: quem opera a venda, ou vendedor com a permissão de NF de saída. */
export function podeEntrarNaConclusao(usuario: Pick<Usuario, 'papel' | 'emiteNfSaida'>): boolean {
  return PAPEIS_QUE_OPERAM_VENDA.has(usuario.papel) || temPermissaoDeNfSaida(usuario)
}

/**
 * Pode concluir este pedido? Quem opera a venda (PAPEIS_QUE_CANCELAM_VENDA): qualquer pedido que a consulta já trouxe,
 * limitado pela Conta e pelo grupo. Vendedor: só o da própria loja, com a permissão.
 */
export function podeEfetivarPedido(usuario: Usuario, lojaDoPedido: string): boolean {
  if (PAPEIS_QUE_OPERAM_VENDA.has(usuario.papel)) return true
  // Não usa recusaDaVendaParaVendedor (nf-saida-vendedor.ts): concluir o pedido não é ver nem emitir a NF de uma venda.
  return usuario.lojaId === lojaDoPedido && temPermissaoDeNfSaida(usuario)
}

/** Ids dos pedidos pendentes que o usuário pode concluir. A tela mostra o botão só por este conjunto. */
export function pedidosEfetivaveisIds(
  usuario: Usuario,
  pedidos: readonly { id: string; lojaId: string; status: string }[],
): Set<string> {
  return new Set(
    pedidos
      .filter(p => p.status === 'pendente' && podeEfetivarPedido(usuario, p.lojaId))
      .map(p => p.id),
  )
}
