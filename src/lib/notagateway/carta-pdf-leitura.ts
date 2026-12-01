import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, notasFiscaisSaida, notasFiscaisSaidaCartas } from '@/lib/db/schema'

/**
 * A carta autorizada, lida já dentro da Conta do usuário; outra Conta, id inexistente e carta que não está
 * autorizada dão o mesmo `undefined`. `contaId` nulo é o admin_geral (vê todas as Contas): a rota ainda confere
 * o acesso ao grupo da carta depois.
 */
export async function cartaAutorizadaDaConta(id: string, contaId: string | null) {
  const [linha] = await db.select({
    carta: notasFiscaisSaidaCartas,
    numeroNf: notasFiscaisSaida.numero,
    chaveNf: notasFiscaisSaida.chave,
    payloadNf: notasFiscaisSaida.payload,
  })
    .from(notasFiscaisSaidaCartas)
    .innerJoin(notasFiscaisSaida, eq(notasFiscaisSaida.id, notasFiscaisSaidaCartas.notaId))
    .innerJoin(grupos, eq(grupos.id, notasFiscaisSaidaCartas.grupoId))
    .where(and(
      eq(notasFiscaisSaidaCartas.id, id),
      eq(notasFiscaisSaidaCartas.situacao, 'autorizada'),
      contaId ? eq(grupos.contaId, contaId) : undefined,
    ))
    .limit(1)
  return linha
}
