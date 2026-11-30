// GET /api/v1/vendas-peca (#324): itens de venda de peça das lojas marcadas, com período e página. Sem sessão; a chave,
// o limite e o registro ficam na casca comChaveDaApi, porque o middleware não cobre /api.
import { NextRequest, NextResponse } from 'next/server'
import { periodoDaApi } from '@/lib/api-leitura-vendas'
import { lerCursorDaVendaPeca } from '@/lib/api-leitura-vendas-pecas'
import { comChaveDaApi } from '@/lib/queries/api-leitura'
import { listarItensVendaPecaDaApi } from '@/lib/queries/api-leitura-vendas-pecas'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const resposta = await comChaveDaApi(req.headers, '/api/v1/vendas-peca', async () => {
    const { searchParams } = req.nextUrl
    const periodo = periodoDaApi({ de: searchParams.get('de'), ate: searchParams.get('ate') })
    if (periodo === null) return { erro: 'parametro_invalido' as const }
    const cursor = lerCursorDaVendaPeca(searchParams.get('cursor'), periodo)
    if (!cursor.ok) return { erro: 'parametro_invalido' as const }
    const { itens, proximaPagina } = await listarItensVendaPecaDaApi(periodo, cursor.cursor)
    return {
      corpo: { de: periodo.de, ate: periodo.ate, itens, proximaPagina },
      linhas: itens.length,
      periodo: { ini: periodo.de, fim: periodo.ate },
    }
  })
  return NextResponse.json(resposta.corpo, { status: resposta.status, headers: { 'Cache-Control': 'no-store', ...resposta.cabecalhos } })
}
