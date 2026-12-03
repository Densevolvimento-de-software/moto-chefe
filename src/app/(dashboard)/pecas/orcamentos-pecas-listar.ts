// Consulta da lista da aba Orçamentos (#421, 3b-1). Esta casca lê o banco e o relógio; as regras (quem vê o quê, texto do
// prazo, busca por número, tamanho da página) estão em src/lib/orcamento-pecas-lista.ts e em orcamento-pecas-prazo.ts.
import { and, count, desc, eq, gte, ilike, inArray, or, sql } from 'drizzle-orm'
import type { getUsuarioLogado } from '@/lib/auth'
import { db } from '@/lib/db'
import { lojas, orcamentosPecas, orcamentosPecasItens, usuarios } from '@/lib/db/schema'
import { hojeBrt } from '@/lib/data-venda'
import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { inicioDaVigencia } from '@/lib/orcamento-pecas-prazo'
import { lojasVisiveis, numeroDaBusca, TAMANHO_PAGINA_ORCAMENTOS, textoDoPrazoEm } from '@/lib/orcamento-pecas-lista'
import { escolheLojaDoEstoque } from './papeis'

type Usuario = Awaited<ReturnType<typeof getUsuarioLogado>>
export type FiltrosDaLista = { q?: string; pagina?: number }

export type LinhaDaLista = {
  id: string
  numero: number
  clienteNome: string | null
  lojaNome: string
  criadoPorNome: string
  alteradoEm: Date
  prazo: string | null
  total: number
  itens: string | null
}
export type ListaDeOrcamentos = { itens: LinhaDaLista[]; total: number; pagina: number; pageSize: number }

const subTotal = sql<string>`(select coalesce(sum(i.quantidade * i.valor_unitario), 0) from orcamentos_pecas_itens i
  where i.orcamento_id = ${sql.raw('"orcamentos_pecas"."id"')})`
const subItens = sql<string | null>`(select string_agg(i.descricao || ' x' || i.quantidade, ', ' order by i.posicao) from ${orcamentosPecasItens} i
  where i.orcamento_id = ${sql.raw('"orcamentos_pecas"."id"')})`

/** Vigente = última alteração dentro dos 7 dias. Vale na consulta, antes de a rotina de exclusão (3d) rodar. */
function condicoes(grupoId: string, lojaIds: readonly string[], busca: string, hoje: string) {
  const numero = numeroDaBusca(busca)
  return and(
    eq(orcamentosPecas.grupoId, grupoId),
    inArray(orcamentosPecas.lojaId, [...lojaIds]),
    gte(orcamentosPecas.alteradoEm, inicioDaVigencia(hoje)),
    busca ? or(ilike(orcamentosPecas.clienteNome, `%${busca}%`), numero !== null ? eq(orcamentosPecas.numero, numero) : undefined) : undefined,
  )
}

const paginaValida = (p?: number) => (p !== undefined && Number.isInteger(p) && p >= 1 ? p : 1)

export async function listarOrcamentosPecas(usuario: Usuario, filtros: FiltrosDaLista = {}): Promise<ListaDeOrcamentos> {
  const pagina = paginaValida(filtros.pagina)
  const busca = filtros.q?.trim() ?? ''
  const hoje = hojeBrt()
  const grupo = await getGrupoAtivo(usuario)
  const lojaIds = lojasVisiveis(escolheLojaDoEstoque(usuario.papel), usuario.lojaId, await listarLojaIdsDoGrupoAtivo(usuario))
  if (lojaIds.length === 0) return { itens: [], total: 0, pagina, pageSize: TAMANHO_PAGINA_ORCAMENTOS }

  const onde = condicoes(grupo.id, lojaIds, busca, hoje)
  const [{ total }] = await db.select({ total: count() }).from(orcamentosPecas).where(onde)
  const linhas = await db.select({
    id: orcamentosPecas.id,
    numero: orcamentosPecas.numero,
    clienteNome: orcamentosPecas.clienteNome,
    lojaNome: orcamentosPecas.lojaNome,
    criadoPorNome: usuarios.nome,
    alteradoEm: orcamentosPecas.alteradoEm,
    total: subTotal,
    itens: subItens,
  })
    .from(orcamentosPecas)
    .innerJoin(usuarios, eq(usuarios.id, orcamentosPecas.criadoPor))
    .where(onde)
    .orderBy(desc(orcamentosPecas.alteradoEm), desc(orcamentosPecas.numero))
    .limit(TAMANHO_PAGINA_ORCAMENTOS)
    .offset((pagina - 1) * TAMANHO_PAGINA_ORCAMENTOS)

  return {
    itens: linhas.map(l => ({ ...l, criadoPorNome: l.criadoPorNome ?? '', prazo: textoDoPrazoEm(l.alteradoEm, hoje), total: Number(l.total) })),
    total: Number(total),
    pagina,
    pageSize: TAMANHO_PAGINA_ORCAMENTOS,
  }
}
