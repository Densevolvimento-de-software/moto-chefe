import { and, desc, eq, isNotNull, notExists, type SQLWrapper } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { historicoEstoque, vendas } from '@/lib/db/schema'

type Executor = Pick<typeof db, 'select'>

/**
 * Vendas que ainda contam para o estoque da moto, retirando as que trouxeram a moto para um
 * CNPJ. Elas ficam no histórico (decisão do Luis, 08/12/2026) e não travam a montagem do ciclo novo. A
 * movimentação (entrada-motos.ts) grava o pedido de cada uma na referência do histórico; a moto que passa
 * por mais de um CNPJ (A → B → C) deixa uma por ciclo encerrado, e todas saem. A data não serve de
 * marca: uma venda lançada com data retroativa passaria pela trava.
 */
export function salesInCurrentCycle(exec: Executor, motorcycleId: string | SQLWrapper) {
  const closedCycle = exec.select({ id: historicoEstoque.id }).from(historicoEstoque)
    .where(and(
      eq(historicoEstoque.motoId, vendas.motoId),
      eq(historicoEstoque.tipo, 'entrada'),
      isNotNull(historicoEstoque.lojaOrigemId),
      eq(historicoEstoque.referenciaId, vendas.pedidoVendaId),
    ))
  return exec.select({ numero: vendas.numero, notaFiscalSaida: vendas.notaFiscalSaida }).from(vendas)
    .where(and(eq(vendas.motoId, motorcycleId), notExists(closedCycle)))
}

export async function vendaDoCicloAtual(exec: Executor, motoId: string) {
  const [venda] = await salesInCurrentCycle(exec, motoId)
    .orderBy(desc(vendas.dataVenda))
    .limit(1)
  return venda ?? null
}
