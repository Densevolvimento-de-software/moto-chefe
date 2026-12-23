import { and, eq, gte } from 'drizzle-orm'
import { db } from '@/lib/db'
import { conciliacoesCartao } from '@/lib/db/schema'
import type { Grupo } from '@/lib/grupo'
import { inicioDaConciliacao } from '@/lib/conciliacao-periodo'
import { cartaoPendente } from '@/lib/cartao-status'

type Executor = Pick<typeof db, '$count'>

/** Pendências de cartão do grupo, com o mesmo corte e o mesmo grupo da tela /conciliacao. */
export function contarPendenciasCartao(grupo: Pick<Grupo, 'id' | 'inicioConciliacao'>, executor: Executor = db): Promise<number> {
  return executor.$count(conciliacoesCartao, and(
    eq(conciliacoesCartao.grupoId, grupo.id),
    cartaoPendente,
    gte(conciliacoesCartao.dataTransacao, inicioDaConciliacao(grupo.inicioConciliacao).dia),
  ))
}
