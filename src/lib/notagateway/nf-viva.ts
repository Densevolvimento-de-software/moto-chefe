import { and, desc, eq, notInArray, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { db } from '@/lib/db'
import { grupos, notasFiscaisSaida } from '@/lib/db/schema'
import { STATUS_MORTOS } from '@/lib/notagateway/status'

type Executor = Pick<typeof db, 'select'>

/** Só as notas de grupos da Conta dada: a NF viva que o vendedor vê não sai da própria Conta (#536). */
export function notaDaConta(contaId: string): SQL {
  return sql`${notasFiscaisSaida.grupoId} in (select ${grupos.id} from ${grupos} where ${grupos.contaId} = ${contaId})`
}

/**
 * A linha (`coluna` = grupo_id) é de um grupo da mesma Conta do grupo dado. O id_externo é único no banco e não leva o
 * grupo: um 2º grupo da Conta colide com o número do 1º. Nota de outra Conta fica de fora (#536).
 */
export function grupoDaMesmaConta(coluna: AnyPgColumn, grupoId: string): SQL {
  return sql`${coluna} in (select ${grupos.id} from ${grupos} where ${grupos.contaId} = (select ${grupos.contaId} from ${grupos} where ${grupos.id} = ${grupoId}))`
}

/**
 * A última NF da venda na Conta do grupo que emite, neste ambiente: a que a recusa e a correção leem. Procura em toda a
 * Conta, porque o emissor pode ter mudado entre duas tentativas (#628).
 */
export async function ultimaNfDaVenda(
  exec: Executor, { vendaId, grupoId, ambiente }: { vendaId: string; grupoId: string; ambiente: 'Homologacao' | 'Producao' },
) {
  const [ultima] = await exec.select({
    status: notasFiscaisSaida.status, motivoStatus: notasFiscaisSaida.motivoStatus, payload: notasFiscaisSaida.payload, tributacaoEditada: notasFiscaisSaida.tributacaoEditada,
  })
    .from(notasFiscaisSaida)
    .where(and(eq(notasFiscaisSaida.vendaId, vendaId), grupoDaMesmaConta(notasFiscaisSaida.grupoId, grupoId), eq(notasFiscaisSaida.ambiente, ambiente)))
    .orderBy(desc(notasFiscaisSaida.criadoEm)).limit(1)
  return ultima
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

/**
 * O `where` das NFs de uma venda. A trava lê sem filtro (ADR-0014: o bloqueio vale com a NF de qualquer Conta);
 * a tela passa o filtro da Conta de quem pergunta. Quem lê é que escolhe o executor e as colunas.
 */
export function notasDaVendaOnde(vendaId: string, filtroDaConta?: SQL): SQL | undefined {
  return and(eq(notasFiscaisSaida.vendaId, vendaId), filtroDaConta)
}

/**
 * As NFs de saída da venda, de qualquer Conta, na forma que a trava do cancelamento lê (ADR-0014). Dentro da
 * transação do cancelamento, depois do FOR UPDATE da venda; a regra fica em travaDoCancelamentoDaVenda (status.ts).
 */
export async function notasDaVendaParaTrava(tx: Executor, vendaId: string) {
  const linhas = await tx.select({
    id: notasFiscaisSaida.id, ambiente: notasFiscaisSaida.ambiente, status: notasFiscaisSaida.status,
    numero: notasFiscaisSaida.numero, dataAutorizacao: notasFiscaisSaida.dataAutorizacao,
  }).from(notasFiscaisSaida).where(notasDaVendaOnde(vendaId))
  return linhas.map(n => ({ ...n, dataAutorizacao: n.dataAutorizacao?.toISOString() ?? null }))
}
