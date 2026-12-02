import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { podeVenderPeca } from './papeis'

type Usuario = Parameters<typeof liberadaNaSessao>[0] & { papel: string }

/**
 * O botão "Orçamento de peças" aparece para quem vende peça, no grupo ativo da sessão com a Liberação gradual
 * `orcamento_pecas` ligada. Papel primeiro: quem não vende nem consulta a liberação. Não há página nem ação:
 * o diálogo não chama o servidor, então esta é a única porta.
 */
export async function orcamentoVisivel(usuario: Usuario): Promise<boolean> {
  return podeVenderPeca(usuario.papel) && (await liberadaNaSessao(usuario, 'orcamento_pecas'))
}
