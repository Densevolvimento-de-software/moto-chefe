import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { closedMonths, toMonthlyStockClosure } from '@/lib/api-leitura-estoque-mensal'
import { codificarCursorDeMetas, type CursorMeta, type PeriodoMeses } from '@/lib/api-leitura-metas'
import { cortarPagina, TAMANHO_DA_PAGINA } from '@/lib/api-leitura-pagina'
import { db } from '@/lib/db'
import { lojas, monthlyStockClosures } from '@/lib/db/schema'
import { lojasQueSaem } from '@/lib/queries/api-leitura'

export async function listMonthlyStockClosures(period: PeriodoMeses, cursor: CursorMeta | null, now: Date) {
  const months = closedMonths(period, now)
  if (months.length === 0) return { fechamentos: [], proximaPagina: null }

  // A grade vem das lojas elegíveis, inclusive quando falta o atestado do mês.
  const month = sql`grade.competencia`
  const afterCursor = cursor
    ? sql`(${month}, ${lojas.id}) > (make_date(${cursor.a}, ${cursor.m}, 1), ${cursor.l}::uuid)`
    : undefined
  const rows = await db.select({
    year: sql<number>`extract(year from ${month})::int`,
    month: sql<number>`extract(month from ${month})::int`,
    storeId: lojas.id,
    storeName: lojas.nome,
    models: monthlyStockClosures.models,
  })
    .from(lojas)
    .crossJoin(sql`unnest(${sql.param(months)}::date[]) as grade(competencia)`)
    .leftJoin(monthlyStockClosures, and(
      eq(monthlyStockClosures.storeId, lojas.id),
      eq(monthlyStockClosures.groupId, lojas.grupoId),
      eq(monthlyStockClosures.month, month),
    ))
    .where(and(inArray(lojas.id, lojasQueSaem()), afterCursor))
    .orderBy(asc(month), asc(lojas.id))
    .limit(TAMANHO_DA_PAGINA + 1)

  const page = cortarPagina(rows)
  const last = page.linhas.at(-1)
  return {
    fechamentos: page.linhas.map(toMonthlyStockClosure),
    proximaPagina: page.temMais && last ? codificarCursorDeMetas({ a: last.year, m: last.month, l: last.storeId }) : null,
  }
}
