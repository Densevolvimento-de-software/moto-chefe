import { inicioDoDiaBrt } from '@/lib/data-venda'

// A conciliação (cartão e PIX) só começou em 01/08/2026. O que existe no banco
// com data anterior veio de importação de histórico e não tem contrapartida pra
// conciliar — essas linhas só entopem a fila de pendentes e inflam os totais das
// telas. Por isso /conciliacao e /pix-mcp não mostram nada antes dessa data, e cada
// grupo pode começar mais tarde (grupos.inicio_conciliacao, #1086).
const INICIO_CONCILIACAO = '2026-08-01'

/**
 * Início da conciliação do grupo: a mais recente entre a data dele e a geral, porque a dele não reabre o histórico.
 * `dia` (AAAA-MM-DD) serve às colunas `date`; `instante` (00:00 de Brasília, não de UTC, senão a véspera depois das
 * 21h entraria), às `timestamptz`.
 */
export function inicioDaConciliacao(doGrupo: string | null) {
  const dia = doGrupo && doGrupo > INICIO_CONCILIACAO ? doGrupo : INICIO_CONCILIACAO
  return { dia, instante: inicioDoDiaBrt(dia) }
}
