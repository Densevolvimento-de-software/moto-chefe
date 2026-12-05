import { and, eq, notInArray, sql, type SQL } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { grupos, notasFiscaisSaida } from '@/lib/db/schema'
import { STATUS_MORTOS } from '@/lib/notagateway/status'

type Executor = Pick<typeof db, 'select'>

/** Só as notas de grupos da Conta dada: a NF viva que o vendedor vê não sai da própria Conta (#536). */
export function notaDaConta(contaId: string): SQL {
  return sql`${notasFiscaisSaida.grupoId} in (select ${grupos.id} from ${grupos} where ${grupos.contaId} = ${contaId})`
}

/**
 * Filtro de NF da Conta de quem pergunta (`usuario.contaId`): admin geral vê todas; sem Conta, nenhuma.
 * O grupo ativo não entra: o admin_rede já sai de usuarioDaRede com a Conta do grupo liberado ativo.
 */
export function filtroDeNfDaConta(usuario: { papel: string; contaId: string | null }): SQL | undefined {
  if (usuario.papel === 'admin_geral') return undefined
  return usuario.contaId ? notaDaConta(usuario.contaId) : sql`false`
}

/**
 * Predicado de NF de saída de produção viva (ADR-0014): autorizada, em emissão ou em cancelamento, ou seja,
 * produção com status fora de STATUS_MORTOS. A trava da venda e a API de vendas (#323) usam esta peça.
 */
export function condicoesDeNfVivaDeProducao(): SQL[] {
  return [eq(notasFiscaisSaida.ambiente, 'Producao'), notInArray(notasFiscaisSaida.status, STATUS_MORTOS)]
}

/** NF de saída de produção que ainda trava a venda (ADR-0014). */
export async function vendaTemNfViva(tx: Executor, vendaId: string): Promise<boolean> {
  const [viva] = await tx.select({ id: notasFiscaisSaida.id }).from(notasFiscaisSaida)
    .where(and(eq(notasFiscaisSaida.vendaId, vendaId), ...condicoesDeNfVivaDeProducao()))
    .limit(1)
  return !!viva
}
