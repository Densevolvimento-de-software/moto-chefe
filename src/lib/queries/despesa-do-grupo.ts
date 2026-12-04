// Regra da despesa sem loja (#472). Loja nula é a estrutura do grupo dela: entra na leitura do grupo e, com recorte de
// lojas, só se o recorte tem loja desse grupo. Filtrar a loja de outro grupo da Conta não traz a estrutura de quem lê.
// Leituras do DRE, da exportação, da API, dos lançamentos manuais e das saídas do banco passam por aqui. O financeiro
// (financeiro/page.tsx) ainda repete a regra à mão: fica para o próximo PR da #472.
import { eq, inArray, isNull, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { lojas } from '@/lib/db/schema'
import { lojasDoGrupo } from '@/lib/conta'

/** Tabela com grupo_id (despesas, despesas_open_finance). Sem recorte: tudo do grupo. */
export function despesaDoGrupo(grupoCol: AnyColumn, lojaCol: AnyColumn, grupoId: string, recorteDeLojas?: string[]): SQL {
  if (recorteDeLojas === undefined) return eq(grupoCol, grupoId)
  if (recorteDeLojas.length === 0) return sql`false`
  const recorteTemLojaDoGrupo = sql`exists (select 1 from ${lojas} l where l.id = any(${sql.param(recorteDeLojas)}::uuid[]) and l.grupo_id = ${grupoId}::uuid)`
  return sql`${eq(grupoCol, grupoId)} and (${inArray(lojaCol, recorteDeLojas)} or (${isNull(lojaCol)} and ${recorteTemLojaDoGrupo}))`
}

/** Caixa não tem grupo_id: o grupo vem da loja. Loja de outro grupo fica de fora do recorte. */
export function lojaCaixaDoGrupo(lojaCol: AnyColumn, grupoId: string, recorteDeLojas: string[]): SQL {
  if (recorteDeLojas.length === 0) return sql`false`
  return sql`${inArray(lojaCol, recorteDeLojas)} and ${inArray(lojaCol, lojasDoGrupo(grupoId))}`
}
