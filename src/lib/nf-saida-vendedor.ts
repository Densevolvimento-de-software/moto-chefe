// Permissão de NF de saída por vendedor (ADR-0024, #533). Regra pura, sem banco nem sessão: o que depende só do pedido e
// do papel do alvo. Alcance do sócio e liberação do grupo ficam na action de concessão.

import { MENSAGEM_PEDIDO_INVALIDO } from './liberacao-gradual-mudanca'

const PAPEL_COM_PERMISSAO_NF_SAIDA = 'vendedor'
export const MENSAGEM_SO_VENDEDOR = 'Só vendedor recebe a permissão de NF de saída'

/** O pedido diz sim (true) ou não (false). Qualquer outro valor é pedido forjado ou defeito da tela. */
export function recusaDoPedidoNfSaida(ligado: unknown): string | null {
  return typeof ligado === 'boolean' ? null : MENSAGEM_PEDIDO_INVALIDO
}

/** Quem pode receber a permissão. A tela e o servidor perguntam aqui, para não decidir de jeitos diferentes. */
export function podeReceberPermissaoNfSaida(papel: string): boolean {
  return papel === PAPEL_COM_PERMISSAO_NF_SAIDA
}

/** Só o vendedor recebe a permissão. O papel vem do banco, nunca do pedido. */
export function recusaDoAlvoNfSaida(papel: string): string | null {
  return podeReceberPermissaoNfSaida(papel) ? null : MENSAGEM_SO_VENDEDOR
}

/** Troca de loja ou de papel do cadastro: nesse caso a permissão de NF de saída cai (#534). */
export function trocouLojaOuPapel(
  antes: { papel: string; lojaId: string | null },
  depois: { papel: string; lojaId: string | null },
): boolean {
  return antes.papel !== depois.papel || antes.lojaId !== depois.lojaId
}
