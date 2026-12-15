import type { PeriodoMeses } from '@/lib/api-leitura-metas'
import { mesBrt } from '@/lib/data-venda'
import { somarMeses } from '@/lib/mes-ano'

export type ModelStockBalance = { modelo: string; saldo: number }

type StockClosureRecord = {
  year: number
  month: number
  storeId: string
  storeName: string
  models: ModelStockBalance[] | null
}

export function closedMonths(period: PeriodoMeses, now: Date): string[] {
  const months: string[] = []
  const currentMonth = mesBrt(now)
  for (let month = period.de; month <= period.ate && month < currentMonth; month = somarMeses(month, 1)) {
    months.push(`${month}-01`)
  }
  return months
}

export function toMonthlyStockClosure(record: StockClosureRecord) {
  const { year, month, storeId, storeName, models } = record
  const scope = { ano: year, mes: month, loja: { id: storeId, nome: storeName } }
  const unavailable = { ...scope, status: 'indisponivel' as const, saldo: null, modelos: null }
  if (!Array.isArray(models) || models.some(item =>
    typeof item?.modelo !== 'string' || !Number.isSafeInteger(item.saldo) || item.saldo <= 0
  )) return unavailable

  const balances = models.map(({ modelo, saldo }) => ({ modelo, saldo }))
  const total = balances.reduce((sum, item) => sum + item.saldo, 0)
  if (!Number.isSafeInteger(total)) return unavailable
  return { ...scope, status: 'comprovado' as const, saldo: total, modelos: balances }
}
