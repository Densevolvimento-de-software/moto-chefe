import { hojeBrt } from '@/lib/data-venda'
import { codificarCursorObjeto, decodificarCursorObjeto } from '@/lib/api-leitura-pagina'
import type { historicoEstoque } from '@/lib/db/schema'

export type StockEntry = { chassi: string; loja: { id: string; nome: string }; dataEntrada: string | null }

export type TenureEvent = Pick<typeof historicoEstoque.$inferSelect,
  'tipo' | 'statusAnterior' | 'statusNovo' | 'lojaOrigemId' | 'lojaDestinoId' | 'referenciaId'
> & {
  storeRevision: number | null
  timestamp: string
  acceptedAt: string | null
}

// undefined preserva a permanência; null encerra a prova sem comprovar uma nova chegada.
function entryInstant(event: TenureEvent, storeId: string): string | null | undefined {
  const { tipo, statusAnterior, statusNovo, lojaOrigemId, lojaDestinoId } = event
  if (tipo === 'entrada') return lojaDestinoId === storeId && statusNovo === 'caixa' ? event.timestamp : null
  if (tipo === 'transferencia_recebida' || tipo === 'transferencia_enviada') {
    if (lojaOrigemId !== null && lojaOrigemId === lojaDestinoId) return undefined
    if (lojaDestinoId !== storeId || event.acceptedAt !== event.timestamp) return null
    return tipo === 'transferencia_recebida' ? event.acceptedAt : undefined
  }
  if (tipo === 'mudanca_status' && lojaOrigemId === null && statusAnterior === 'em_transporte' && statusNovo === 'caixa' && lojaDestinoId !== null) {
    return lojaDestinoId === storeId ? event.timestamp : null
  }
  return undefined
}

export function confirmedEntryDate(storeId: string, events: readonly TenureEvent[], storeRevision: number): string | null {
  const currentEvents = events.filter(event => event.storeRevision === storeRevision)
  const marks = currentEvents.flatMap(event => {
    const instant = entryInstant(event, storeId)
    return instant === undefined ? [] : [{ ...event, instant }]
  }).toSorted((left, right) => right.timestamp.localeCompare(left.timestamp))
  const [latest] = marks
  if (!latest?.instant || marks.some(mark => mark.timestamp === latest.timestamp && (
    mark.instant !== latest.instant || mark.lojaOrigemId !== latest.lojaOrigemId ||
    mark.lojaDestinoId !== latest.lojaDestinoId || mark.referenciaId !== latest.referenciaId
  ))) return null
  if (currentEvents.some(event => {
    if (event.timestamp < latest.timestamp) return false
    // O cancelamento registra a loja da venda, que pode ser de um ciclo anterior.
    if (event.tipo === 'mudanca_status' && event.statusAnterior === 'vendida' && event.statusNovo === 'montada' &&
      event.lojaOrigemId === null && event.referenciaId === null) return false
    if (event.timestamp === latest.timestamp) {
      if (entryInstant(event, storeId) !== undefined) return false
      if (event.tipo === 'transferencia_enviada' && latest.acceptedAt !== null &&
        event.acceptedAt === latest.acceptedAt && event.referenciaId === latest.referenciaId) return false
    }
    return (event.lojaOrigemId !== null && event.lojaOrigemId !== storeId) ||
      (event.lojaDestinoId !== null && event.lojaDestinoId !== storeId)
  })) return null

  return hojeBrt(new Date(latest.instant))
}

export const encodeStockEntryCursor = (chassi: string) => codificarCursorObjeto({ c: chassi })

export function readStockEntryCursor(cursor: string | null): { ok: true; chassi: string | null } | { ok: false } {
  if (cursor === null) return { ok: true, chassi: null }
  const value = decodificarCursorObjeto(cursor)
  if (!value || Object.keys(value).length !== 1 || typeof value.c !== 'string' || value.c.includes('\u0000')) return { ok: false }
  return { ok: true, chassi: value.c }
}
