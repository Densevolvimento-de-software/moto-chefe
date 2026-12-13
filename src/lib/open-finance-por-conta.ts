// Open Finance por conta (#634, ADR-0028): regras puras, sem banco, sem rede e sem data atual. A casca lê
// open_finance_contas e passa a linha com as travas e a outra Rede já calculadas; a data entra por parâmetro.
import type { openFinanceContas } from '@/lib/db/schema'
import { custoPixDoCampo } from './custo-pix'

type LinhaDaConta = typeof openFinanceContas.$inferSelect

/** O que a casca calcula no banco: conta de titular de loja de outra Rede, e "Sim" da mesma conta em outro grupo, por pergunta. */
export type SituacaoDaConta = { titularDeOutraRede: boolean; travadaPix: boolean; travadaDespesa: boolean }

export type ContaDoGrupo = Pick<LinhaDaConta, 'tipo' | 'pix' | 'despesa' | 'despesaDesde' | 'respondidoEm' | 'ausenteDesde'> & SituacaoDaConta

export type EstadoDaConta = 'titular_outra_rede' | 'sem_perguntas' | 'sumiu' | 'respondida' | 'travada_outro_grupo' | 'nova_sem_resposta'

/**
 * Um estado por conta, pela ordem abaixo (o primeiro que vale ganha). Titular de outra Rede vem antes de tudo: a loja
 * não vê essa conta, nem o nome dela. Sem perguntas antes de sumiu: "os PIX dela pararam de chegar" seria falso para
 * poupança e cartão. Sumiu antes de respondida: a página mostra a conta apagada, com as respostas guardadas. Travada
 * antes de nova: conta de outro grupo não gera aviso de conta nova.
 */
export function estadoDaConta(c: ContaDoGrupo): EstadoDaConta {
  if (c.titularDeOutraRede) return 'titular_outra_rede'
  // A tabela só aceita corrente, poupanca e cartao; fora de corrente, a conta fica sem perguntas (nunca entra no PIX).
  if (c.tipo !== 'corrente') return 'sem_perguntas'
  if (c.ausenteDesde !== null) return 'sumiu'
  if (c.respondidoEm !== null) return 'respondida'
  if (c.travadaPix || c.travadaDespesa) return 'travada_outro_grupo'
  return 'nova_sem_resposta'
}

/**
 * Entra no PIX: "Sim" numa conta respondida e presente. A trava de outro grupo não entra aqui: a conta que já está
 * em dois grupos segue como hoje até a junção (#637), e a trava só barra resposta nova.
 */
export function contaEntraNoPix(c: ContaDoGrupo): boolean {
  return estadoDaConta(c) === 'respondida' && c.pix
}

/**
 * Entra em Despesas: "Sim" e a data do lançamento a partir de `despesa_desde` (nulo = desde o começo). `data` e
 * `despesaDesde` são YYYY-MM-DD: texto nessa forma compara em ordem de data, sem fuso.
 */
export function contaEntraEmDespesas(c: ContaDoGrupo, data: string): boolean {
  return estadoDaConta(c) === 'respondida' && c.despesa && (c.despesaDesde === null || data >= c.despesaDesde)
}

// Teto da conta, e não o de custoPixDoCampo (99,99%): um "20" digitado no lugar de "0,20" ficaria gravado em cada PIX.
const TETO_CUSTO_DA_CONTA = 0.1

/** Frase da tela quando o custo da conta sai da faixa (texto do protótipo aprovado). */
export const CUSTO_DA_CONTA_FORA_DA_FAIXA = 'O custo do PIX vai de 0% a 10%.'

/** Custo da conta vindo do campo da tela, em fração (0,20 vira 0.002): de 0 a 10%; vazio vale 0; fora disso ou ilegível, null. */
export function custoDaContaDoCampo(texto: string): number | null {
  const taxa = custoPixDoCampo(texto)
  return taxa !== null && taxa <= TETO_CUSTO_DA_CONTA ? taxa : null
}
