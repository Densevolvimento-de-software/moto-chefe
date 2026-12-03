// Consulta da lista da aba Orçamentos (#421, 3b-1). Esta casca lê o banco e o relógio; as regras (quem vê o quê, texto do
// prazo, busca por número, tamanho da página) estão em src/lib/orcamento-pecas-lista.ts e em orcamento-pecas-prazo.ts.
import { and, count, desc, eq, ilike, or, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { lojas, orcamentosPecas, orcamentosPecasItens, usuarios } from '@/lib/db/schema'
import { hojeBrt } from '@/lib/data-venda'
import { cabeNoIntegerDoBanco } from '@/lib/numero-inteiro-banco'
import { numeroDaBusca, TAMANHO_PAGINA_ORCAMENTOS, textoDoPrazoEm } from '@/lib/orcamento-pecas-lista'
import { condicaoDoEscopo, escopoDoUsuario, type Usuario } from './orcamentos-pecas-escopo'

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

function condicaoDaBusca(busca: string) {
  if (!busca) return undefined
  const numero = numeroDaBusca(busca)
  return or(ilike(orcamentosPecas.clienteNome, `%${busca}%`), numero !== null ? eq(orcamentosPecas.numero, numero) : undefined)
}

// Página que não é página, ou que não cabe no integer, volta para a 1: o offset não pode passar do que o banco aceita.
const paginaValida = (p?: number) => (p !== undefined && Number.isInteger(p) && p >= 1 && cabeNoIntegerDoBanco(p) ? p : 1)

export async function listarOrcamentosPecas(usuario: Usuario, filtros: FiltrosDaLista = {}): Promise<ListaDeOrcamentos> {
  const pagina = paginaValida(filtros.pagina)
  const busca = filtros.q?.trim() ?? ''
  const hoje = hojeBrt()
  const escopo = await escopoDoUsuario(usuario)
  if (!escopo) return { itens: [], total: 0, pagina, pageSize: TAMANHO_PAGINA_ORCAMENTOS }

  const onde = and(condicaoDoEscopo(escopo, hoje), condicaoDaBusca(busca))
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
