import { NextRequest, NextResponse } from 'next/server'
import { readStockEntryCursor } from '@/lib/api-leitura-entradas-estoque'
import { comChaveDaApi } from '@/lib/queries/api-leitura'
import { listStockEntries } from '@/lib/queries/api-leitura-entradas-estoque'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const response = await comChaveDaApi(request.headers, '/api/v1/entradas-estoque', async () => {
    const cursor = readStockEntryCursor(request.nextUrl.searchParams.get('cursor'))
    if (!cursor.ok) return { erro: 'parametro_invalido' as const }
    const body = await listStockEntries(cursor.chassi)
    return { corpo: body, linhas: body.entradas.length }
  })
  return NextResponse.json(response.corpo, { status: response.status, headers: { 'Cache-Control': 'no-store', ...response.cabecalhos } })
}
