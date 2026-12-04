// Permissão de NF de saída por vendedor (ADR-0024, #533). Regra pura, sem banco nem sessão: o que depende só do pedido e
// do papel do alvo. Alcance do sócio e liberação do grupo ficam na action de concessão.

import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'

export const PAPEL_COM_PERMISSAO_NF_SAIDA = 'vendedor'
export const MENSAGEM_SO_VENDEDOR = 'Só vendedor recebe a permissão de NF de saída'

/** O pedido diz sim (true) ou não (false). Qualquer outro valor é pedido forjado ou defeito da tela. */
export function recusaDoPedidoNfSaida(ligado: unknown): string | null {
  return typeof ligado === 'boolean' ? null : MENSAGEM_PEDIDO_INVALIDO
}

/** Só o vendedor recebe a permissão. O papel vem do banco, nunca do pedido. */
export function recusaDoAlvoNfSaida(papel: string): string | null {
  return papel === PAPEL_COM_PERMISSAO_NF_SAIDA ? null : MENSAGEM_SO_VENDEDOR
}
