import { and, asc, eq, gte, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas, modelos, motos, vendas } from '@/lib/db/schema'
import { inicioDoDiaBrt } from '@/lib/data-venda'
import { assinadasComData } from '@/lib/checklist-pendencia'
import { nomeDoModeloNaLoja } from '@/lib/modelos-da-conta'
import { INICIO_REGRA_DOCUMENTOS } from '@/lib/pendencias-venda'
import { pendenciasDasVendas, type PendenciaChecklist } from '@/lib/pendencias-checklist'
import { checklistAssinadasDaVenda } from '@/lib/queries/checklist-assinadas'

// Lojas vêm do servidor (lojaIdsDoEscopo), nunca da tela; a Conta entra no where mesmo assim, para a consulta
// não confiar só na lista. Corte e regra estão em pendenciasDasVendas.
export async function listarPendenciasChecklist(contaId: string, lojaIds: readonly string[]): Promise<PendenciaChecklist[]> {
  if (lojaIds.length === 0) return []
  const desde = inicioDoDiaBrt(INICIO_REGRA_DOCUMENTOS)
  const linhas = await db
    .select({
      id: vendas.id,
      numero: vendas.numero,
      dataVenda: vendas.dataVenda,
      lojaNome: lojas.nome,
      modelo: nomeDoModeloNaLoja(vendas.lojaId),
      clienteNome: vendas.clienteNome,
      checklistAssinadas: checklistAssinadasDaVenda(vendas.id),
    })
    .from(vendas)
    .innerJoin(lojas, eq(vendas.lojaId, lojas.id))
    .innerJoin(grupos, eq(lojas.grupoId, grupos.id))
    .innerJoin(motos, eq(vendas.motoId, motos.id))
    .innerJoin(modelos, eq(motos.modeloId, modelos.id))
    .where(and(eq(grupos.contaId, contaId), inArray(vendas.lojaId, [...lojaIds]), gte(vendas.dataVenda, desde)))
    .orderBy(asc(vendas.dataVenda))
  return pendenciasDasVendas(
    linhas.map(({ checklistAssinadas, ...venda }) => ({ ...venda, assinadas: assinadasComData(checklistAssinadas) })),
    desde,
  )
}
