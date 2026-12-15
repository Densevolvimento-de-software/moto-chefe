import { and, asc, eq, gt, inArray, notExists, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { historicoEstoque, lojas, modelos, motos, transferencias } from '@/lib/db/schema'
import { confirmedEntryDate, encodeStockEntryCursor, type StockEntry, type TenureEvent } from '@/lib/api-leitura-entradas-estoque'
import { cortarPagina, TAMANHO_DA_PAGINA } from '@/lib/api-leitura-pagina'
import { lojasQueSaem } from '@/lib/queries/api-leitura'
import { marcaDoPainel } from '@/lib/queries/painel-fabrica'
import { motoNoShowroom } from '@/lib/queries/showroom'
import { salesInCurrentCycle } from '@/lib/venda-do-ciclo'

export async function listStockEntries(cursor: string | null): Promise<{ entradas: StockEntry[]; proximaPagina: string | null }> {
  const page = db.$with('entry_page').as(db
    .select({ id: motos.id, chassi: motos.chassi, storeId: motos.lojaId, storeName: lojas.nome, storeRevision: motos.revisaoLoja })
    .from(motos)
    .innerJoin(lojas, eq(lojas.id, motos.lojaId))
    .innerJoin(modelos, eq(modelos.id, motos.modeloId))
    .where(and(
      inArray(motos.lojaId, lojasQueSaem()), marcaDoPainel(), motoNoShowroom(),
      inArray(motos.status, ['caixa', 'montada']), notExists(salesInCurrentCycle(db, motos.id)),
      cursor === null ? undefined : gt(motos.chassi, cursor),
    ))
    .orderBy(asc(motos.chassi))
    .limit(TAMANHO_DA_PAGINA + 1))

  // Preserva os microssegundos na ordem dos marcos e não lê observações livres.
  const history = db.$with('entry_history').as(db
    .select({
      motoId: historicoEstoque.motoId,
      events: sql<TenureEvent[]>`jsonb_agg(jsonb_build_object(
        'tipo', ${historicoEstoque.tipo}, 'statusAnterior', ${historicoEstoque.statusAnterior},
        'statusNovo', ${historicoEstoque.statusNovo}, 'lojaOrigemId', ${historicoEstoque.lojaOrigemId},
        'lojaDestinoId', ${historicoEstoque.lojaDestinoId}, 'referenciaId', ${historicoEstoque.referenciaId},
        'storeRevision', ${historicoEstoque.revisaoLoja},
        'timestamp', to_char(${historicoEstoque.data} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'acceptedAt', to_char(${transferencias.dataResposta} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      ))`.as('events'),
    })
    .from(historicoEstoque)
    .innerJoin(page, and(eq(page.id, historicoEstoque.motoId), eq(page.storeRevision, historicoEstoque.revisaoLoja)))
    .leftJoin(transferencias, and(
      eq(historicoEstoque.referenciaTipo, 'transferencia'), eq(transferencias.id, historicoEstoque.referenciaId),
      eq(transferencias.motoId, historicoEstoque.motoId), eq(transferencias.lojaOrigemId, historicoEstoque.lojaOrigemId),
      eq(transferencias.lojaDestinoId, historicoEstoque.lojaDestinoId), eq(transferencias.status, 'aceita'),
    ))
    .groupBy(historicoEstoque.motoId))

  const candidates = await db.with(page, history)
    .select({ chassi: page.chassi, storeId: page.storeId, storeName: page.storeName, storeRevision: page.storeRevision, events: history.events })
    .from(page)
    .leftJoin(history, eq(history.motoId, page.id))
    .orderBy(asc(page.chassi))
  const { linhas, temMais } = cortarPagina(candidates)
  const last = linhas.at(-1)
  return {
    entradas: linhas.map(row => ({
      chassi: row.chassi,
      loja: { id: row.storeId, nome: row.storeName },
      dataEntrada: confirmedEntryDate(row.storeId, row.events ?? [], row.storeRevision),
    })),
    proximaPagina: temMais && last ? encodeStockEntryCursor(last.chassi) : null,
  }
}
