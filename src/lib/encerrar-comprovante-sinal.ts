import { and, eq } from 'drizzle-orm'
import type { db } from '@/lib/db'
import { demandas } from '@/lib/db/schema'

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

// A referência ao comprovante do sinal sai do banco na mesma transação que encerra a demanda.
// O arquivo no Storage fica para o cron diário, que apaga o que nenhuma demanda aponta.

/**
 * Venda direta com a demanda vinculada: zera os comprovantes da demanda, só na loja da moto.
 * Pré-condição: chamar só depois que o `update` que marca a demanda `atendida` por esta venda
 * pegou a linha (status 'aberta'). Demanda já atendida por uma reserva ativa guarda o
 * comprovante até a venda da reserva; este helper não confere status.
 */
export async function soltarComprovantesDaDemandaTx(tx: Tx, demandaId: string, lojaId: string): Promise<void> {
  await tx.update(demandas)
    .set({ comprovantesSinal: null })
    .where(and(eq(demandas.id, demandaId), eq(demandas.lojaId, lojaId)))
}

/** Reserva convertida em venda ou cancelada: zera os comprovantes das demandas que ela atendeu. */
export async function soltarComprovantesDaReservaTx(tx: Tx, reservaId: string): Promise<void> {
  await tx.update(demandas)
    .set({ comprovantesSinal: null })
    .where(eq(demandas.reservaId, reservaId))
}
