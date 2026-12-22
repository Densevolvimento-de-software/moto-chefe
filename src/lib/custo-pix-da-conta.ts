import { and, eq } from 'drizzle-orm'
import type { GrupoComConta } from './acesso-grupo'
import type { CustosDoPix } from './custo-pix'
import { custoPixTaxaDoGrupo } from './custo-pix-grupo'
import { db } from './db'
import { openFinanceContas } from './db/schema'
import { grupoNoFluxoPorConta } from './open-finance-sync-por-conta'

// Módulo à parte de `custo-pix-grupo.ts` de propósito: `grupoNoFluxoPorConta` chega a `custo-pix-grupo` pelas respostas do Open Finance, e juntar os dois fecharia um ciclo de import.

/**
 * Os custos do PIX do grupo: o do grupo (Precificação) e, se ele lê o Open Finance por conta (`grupoNoFluxoPorConta`), o guardado em cada conta. Fora do fluxo, só o do grupo, como sempre.
 * As linhas são só deste grupo E desta Conta (a mesma conta do mcp.ai pode ter linha em outro grupo); `taxaDoPix` escolhe a do PIX.
 */
export async function custosDoPixDoGrupo(grupo: GrupoComConta): Promise<CustosDoPix> {
  const [doGrupo, noFluxo] = await Promise.all([custoPixTaxaDoGrupo(grupo.id), grupoNoFluxoPorConta(grupo.id)])
  if (!noFluxo) return { doGrupo, porConta: null, comPix: [] }
  const linhas = await db.select({ contaMcpai: openFinanceContas.contaMcpai, taxa: openFinanceContas.pixCustoTaxa, pix: openFinanceContas.pix, ausenteDesde: openFinanceContas.ausenteDesde }).from(openFinanceContas)
    .where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId)))
  return { doGrupo, porConta: new Map(linhas.map(l => [l.contaMcpai, Number(l.taxa)])), comPix: linhas.filter(l => l.pix && l.ausenteDesde === null).map(l => Number(l.taxa)) }
}
