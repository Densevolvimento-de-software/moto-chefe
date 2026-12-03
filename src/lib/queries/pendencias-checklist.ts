import { and, asc, eq, gte, inArray, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas, modelos, motos, vendas } from '@/lib/db/schema'
import { inicioDoDiaBrt } from '@/lib/data-venda'
import { assinadasComData } from '@/lib/checklist-pendencia'
import { nomeDoModeloNaLoja } from '@/lib/modelos-da-conta'
import { INICIO_REGRA_DOCUMENTOS } from '@/lib/pendencias-venda'
import { pendenciasDasVendas, type PendenciaChecklist } from '@/lib/pendencias-checklist'
import { checklistAssinadasDaVenda, CHECKLIST_ENTREGA_ASSINADA } from '@/lib/queries/checklist-assinadas'

// Pré-filtro só para não trazer vendas sem NÃO: superconjunto da regra, que continua em itensPendentes.
// jsonb_path_exists no modo lax não lança erro com formato inesperado (um itens em texto derrubaria a lista).
const CAMINHO_NAO = '$.itens.* ? (@ == "nao")'
const TEM_NAO_EM_DIGITAL = sql`exists (
  select 1 from documentos_assinatura d
  where d.venda_id = ${vendas.id} and ${CHECKLIST_ENTREGA_ASSINADA}
    and d.assinatura_modo = 'digital' and jsonb_path_exists(d.respostas_json, ${CAMINHO_NAO}::jsonpath))`

// Lojas vêm do servidor (lojasDoUsuario), nunca da tela; a Conta entra no where mesmo assim, para a consulta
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
    .where(and(eq(grupos.contaId, contaId), inArray(vendas.lojaId, [...lojaIds]), gte(vendas.dataVenda, desde), TEM_NAO_EM_DIGITAL))
    .orderBy(asc(vendas.dataVenda))
  return pendenciasDasVendas(
    linhas.map(({ checklistAssinadas, ...venda }) => ({ ...venda, assinadas: assinadasComData(checklistAssinadas) })),
    desde,
  )
}
