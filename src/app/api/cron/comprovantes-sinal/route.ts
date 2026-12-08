import { NextRequest, NextResponse } from 'next/server'
import { sql } from 'drizzle-orm'
import { cronAutorizado } from '@/lib/cron-auth'
import { db } from '@/lib/db'
import { clienteSupabaseAdmin } from '@/lib/supabase/admin'
import { apagarComprovantesSinalOrfaos } from '@/lib/comprovante-sinal-limpeza'
import type { Armazem } from '@/lib/armazem-listagem'

export const dynamic = 'force-dynamic'

const BUCKET = 'comprovantes'

async function referenciados(caminhos: string[]): Promise<Set<string>> {
  if (caminhos.length === 0) return new Set()
  const r = (await db.execute(
    sql`select c from demandas, unnest(comprovantes_sinal) c where comprovantes_sinal && ${caminhos}::text[]`,
  )) as unknown as { rows: { c: string }[] }
  return new Set(r.rows.map(l => l.c))
}

// Comprovante de sinal enviado e nunca fechado em demanda (upload abandonado) sai uma vez por dia.
export async function GET(req: NextRequest) {
  if (!cronAutorizado(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const bucket = clienteSupabaseAdmin().storage.from(BUCKET)
  const armazem: Armazem = {
    async listar(pasta, offset, limit) {
      const { data, error } = await bucket.list(pasta, { offset, limit })
      if (error) {
        console.error(`[cron comprovantes-sinal] falha ao listar "${pasta}":`, error.message)
        throw error
      }
      return data
    },
    async remover(caminhos) {
      const { error } = await bucket.remove(caminhos)
      if (error) throw new Error(`falha ao apagar comprovantes órfãos: ${error.message}`)
    },
  }
  const { apagados, falhas } = await apagarComprovantesSinalOrfaos(armazem, referenciados, new Date())
  // 500 com falha: limpeza parcial não pode passar por sucesso no painel de crons.
  if (falhas > 0) return NextResponse.json({ ok: false, apagados, falhas }, { status: 500 })
  return NextResponse.json({ ok: true, apagados })
}
