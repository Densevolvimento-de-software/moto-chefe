import { and, desc, eq, isNotNull, ne } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { historicoEstoque, vendas } from '@/lib/db/schema'

type Executor = Pick<typeof db, 'select'>

/**
 * Venda que ainda conta para o estoque da moto: a mais recente, menos a que trouxe a moto para o CNPJ
 * atual. Essa fica no histórico (decisão do Luis, 08/12/2026) e não trava a montagem do ciclo novo. A
 * movimentação (entrada-motos.ts) grava o pedido dessa venda na referência do histórico. A data não
 * serve de marca: uma venda lançada com data retroativa passaria pela trava.
 */
export async function vendaDoCicloAtual(exec: Executor, motoId: string) {
  const [movida] = await exec.select({ pedidoId: historicoEstoque.referenciaId }).from(historicoEstoque)
    .where(and(eq(historicoEstoque.motoId, motoId), eq(historicoEstoque.tipo, 'entrada'), isNotNull(historicoEstoque.lojaOrigemId)))
    .orderBy(desc(historicoEstoque.data))
    .limit(1)
  const [venda] = await exec.select({ numero: vendas.numero, notaFiscalSaida: vendas.notaFiscalSaida }).from(vendas)
    .where(and(eq(vendas.motoId, motoId), movida?.pedidoId ? ne(vendas.pedidoVendaId, movida.pedidoId) : undefined))
    .orderBy(desc(vendas.dataVenda))
    .limit(1)
  return venda ?? null
}
