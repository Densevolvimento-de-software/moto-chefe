import { NextRequest, NextResponse } from 'next/server'
import { lerCursorDeMetas, periodoDeMesesDaApi, periodoParaAcesso } from '@/lib/api-leitura-metas'
import { comChaveDaApi } from '@/lib/queries/api-leitura'
import { listMonthlyStockClosures } from '@/lib/queries/api-leitura-estoque-mensal'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const response = await comChaveDaApi(req.headers, '/api/v1/estoque-mensal', async () => {
    const { searchParams } = req.nextUrl
    const period = periodoDeMesesDaApi({ de: searchParams.get('de'), ate: searchParams.get('ate') })
    if (period === null) return { erro: 'parametro_invalido' as const }
    const cursor = lerCursorDeMetas(searchParams.get('cursor'), period)
    if (!cursor.ok) return { erro: 'parametro_invalido' as const }
    const page = await listMonthlyStockClosures(period, cursor.cursor, new Date())
    return {
      corpo: { de: period.de, ate: period.ate, fechamentos: page.fechamentos, proximaPagina: page.proximaPagina },
      linhas: page.fechamentos.length,
      periodo: periodoParaAcesso(period),
    }
  })
  return NextResponse.json(response.corpo, { status: response.status, headers: { 'Cache-Control': 'no-store', ...response.cabecalhos } })
}
