import { and, desc, eq, isNotNull, notInArray } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { historicoEstoque, vendas } from '@/lib/db/schema'

type Executor = Pick<typeof db, 'select'>

/**
 * Venda que ainda conta para o estoque da moto: a mais recente, menos as que trouxeram a moto para um
 * CNPJ. Elas ficam no histórico (decisão do Luis, 08/12/2026) e não travam a montagem do ciclo novo. A
 * movimentação (entrada-motos.ts) grava o pedido de cada uma na referência do histórico; a moto que passa
 * por mais de um CNPJ (A → B → C) deixa uma por ciclo encerrado, e todas saem. A data não serve de
 * marca: uma venda lançada com data retroativa passaria pela trava.
 */
export async function vendaDoCicloAtual(exec: Executor, motoId: string) {
  const movidas = await exec.select({ pedidoId: historicoEstoque.referenciaId }).from(historicoEstoque)
    .where(and(
      eq(historicoEstoque.motoId, motoId),
      eq(historicoEstoque.tipo, 'entrada'),
      isNotNull(historicoEstoque.lojaOrigemId),
      isNotNull(historicoEstoque.referenciaId),
    ))
  const pedidosDosCiclosEncerrados = movidas.flatMap(m => (m.pedidoId ? [m.pedidoId] : []))
  const [venda] = await exec.select({ numero: vendas.numero, notaFiscalSaida: vendas.notaFiscalSaida }).from(vendas)
    .where(and(eq(vendas.motoId, motoId), pedidosDosCiclosEncerrados.length ? notInArray(vendas.pedidoVendaId, pedidosDosCiclosEncerrados) : undefined))
    .orderBy(desc(vendas.dataVenda))
    .limit(1)
  return venda ?? null
}
