'use server'
import { db } from '@/lib/db'
import { motos, historicoEstoque } from '@/lib/db/schema'
import { and, eq, sql } from 'drizzle-orm'
import { getUsuarioLogado } from '@/lib/auth'
import { mudarStatusMoto } from '@/lib/mudar-status-moto'
import { revalidatePath } from 'next/cache'
import { conferirVinculosDaConta } from '@/lib/vinculos-da-conta'
import { exigirMotoPodeIrAoDestino } from '@/lib/moto-do-usuario'
import { acao, RecusaUsuario } from '@/lib/resultado-action'

async function assertAdmin() {
  const u = await getUsuarioLogado()
  if (u.papel !== 'admin_geral') throw new RecusaUsuario('Acesso restrito ao Admin Geral')
  return u
}

// Recusa volta como valor ({ ok: false, erro }): em produção o React troca a mensagem do throw (#404).
export async function reatribuirLojaMotaAction(...a: Parameters<typeof reatribuirLojaMota>) {
  return acao(() => reatribuirLojaMota(...a))
}

async function reatribuirLojaMota(motoId: string, novaLojaId: string, observacao: string) {
  const admin = await assertAdmin()

  const [moto] = await db.select().from(motos).where(eq(motos.id, motoId)).limit(1)
  if (!moto) throw new RecusaUsuario('Moto não encontrada')
  if (moto.status !== 'faturada') throw new RecusaUsuario('Reatribuição de loja só permitida para motos com status "faturada"')
  if (!observacao) throw new RecusaUsuario('Observação obrigatória para reatribuição de loja')
  // Reatribuir é trocar de loja dentro da mesma Conta; levar a moto para outra Conta, não.
  await conferirVinculosDaConta(moto.lojaId, { novaLojaId }, admin.grupoLiberado)
  await exigirMotoPodeIrAoDestino(db, motoId, novaLojaId)

  await db.transaction(async tx => {
    const [updated] = await tx.update(motos).set({ lojaId: novaLojaId })
      .where(and(eq(motos.id, motoId), eq(motos.lojaId, moto.lojaId), eq(motos.status, moto.status)))
      .returning({ id: motos.id })
    if (!updated) throw new Error('Moto não encontrada')

    await tx.insert(historicoEstoque).values({
      motoId,
      lojaOrigemId: moto.lojaId,
      lojaDestinoId: novaLojaId,
      usuarioId: admin.id,
      tipo: 'transferencia_enviada',
      observacao: `Reatribuição de loja pelo Admin: ${observacao}`,
      data: sql`clock_timestamp()`,
    })
  })

  revalidatePath('/estoque')
  revalidatePath(`/estoque/${motoId}`)
}

export async function correcaoStatusAdminAction(motoId: string, novoStatus: string, observacao: string) {
  const admin = await assertAdmin()
  if (!observacao) throw new Error('Observação obrigatória para correção de status')

  await mudarStatusMoto({ motoId, novoStatus, usuarioId: admin.id, observacao })
  revalidatePath(`/estoque/${motoId}`)
}
