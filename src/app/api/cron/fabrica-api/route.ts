import { NextRequest, NextResponse } from 'next/server'
import { and, eq, isNotNull } from 'drizzle-orm'
import { cronAutorizado } from '@/lib/cron-auth'
import { db } from '@/lib/db'
import { lojas } from '@/lib/db/schema'
import { sincronizarLojasFabricaApi } from '@/lib/fabrica-api/por-loja'

// Uma loja por vez, cada uma com listagem e detalhes na API da fábrica.
export const maxDuration = 300
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  if (!cronAutorizado(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Todas as lojas ativas com chave, de todos os grupos: cada loja só grava nas próprias linhas.
  const comChave = await db.select({ id: lojas.id }).from(lojas)
    .where(and(eq(lojas.ativa, true), isNotNull(lojas.fabricaApiChave)))
  const resultados = await sincronizarLojasFabricaApi(comChave.map(l => l.id))
  return NextResponse.json({ ok: true, resultados })
}
