import { and, eq } from 'drizzle-orm'
import type { GrupoComConta } from './acesso-grupo'
import type { CustosDoPix } from './custo-pix'
import { custoPixTaxaDoGrupo } from './custo-pix-grupo'
import { db } from './db'
import { openFinanceContas } from './db/schema'
import { contaEntraNoPix } from './open-finance-por-conta'
import { titularDeOutraRede } from './open-finance-respostas'
import { grupoNoFluxoPorConta } from './open-finance-sync-por-conta'

// Módulo à parte de `custo-pix-grupo.ts` de propósito: `grupoNoFluxoPorConta` chega a `custo-pix-grupo` pelas respostas do Open Finance, e juntar os dois fecharia um ciclo de import.

/**
 * Os custos do PIX do grupo: o do grupo (Precificação) e, se ele lê o Open Finance por conta (`grupoNoFluxoPorConta`), o guardado em cada conta. Fora do fluxo, só o do grupo, como sempre.
 * As linhas são só deste grupo E desta Conta (a mesma conta do mcp.ai pode ter linha em outro grupo); `taxaDoPix` escolhe a do PIX.
 */
export async function custosDoPixDoGrupo(grupo: GrupoComConta): Promise<CustosDoPix> {
  const [doGrupo, noFluxo] = await Promise.all([custoPixTaxaDoGrupo(grupo.id), grupoNoFluxoPorConta(grupo.id)])
  if (!noFluxo) return { doGrupo, porConta: null, comPix: [] }
  const linhas = await db.select({ contaMcpai: openFinanceContas.contaMcpai, banco: openFinanceContas.banco, final: openFinanceContas.final, titular: openFinanceContas.titularDocumento, taxa: openFinanceContas.pixCustoTaxa, pix: openFinanceContas.pix, ausenteDesde: openFinanceContas.ausenteDesde, tipo: openFinanceContas.tipo, respondidoEm: openFinanceContas.respondidoEm, despesa: openFinanceContas.despesa, despesaDesde: openFinanceContas.despesaDesde }).from(openFinanceContas)
    .where(and(eq(openFinanceContas.grupoId, grupo.id), eq(openFinanceContas.contaId, grupo.contaId)))
  const comSim = linhas.filter(l => l.pix && l.ausenteDesde === null)
  // Entra em `comPix` quem o sync do PIX lê (`contaEntraNoPix`: corrente, presente e respondida, e titular que não é de loja de outra Rede), pela mesma função: a poupança que o banco passou a mandar fica com o "Sim" guardado, mas não recebe PIX. As travas de outro grupo não entram (a regra do sync também as ignora). O titular é o guardado, uma consulta por titular distinto, só nas contas com "Sim".
  const titulares = [...new Set(comSim.flatMap(l => (l.titular ? [l.titular] : [])))]
  const deOutraRede = new Set<string>()
  for (const t of titulares) if (await titularDeOutraRede(db, grupo.contaId, t)) deOutraRede.add(t)
  const comPix = comSim
    .filter(l => contaEntraNoPix({ ...l, titularDeOutraRede: l.titular !== null && deOutraRede.has(l.titular), travadaPix: false, travadaDespesa: false }))
    .map(l => ({ banco: l.banco, final: l.final, taxa: Number(l.taxa) }))
  return { doGrupo, porConta: new Map(linhas.map(l => [l.contaMcpai, Number(l.taxa)])), comPix }
}
