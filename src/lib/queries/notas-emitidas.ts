import { and, desc, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { fimDoDiaBrt, inicioDoDiaBrt } from '@/lib/data-venda'
import { grupos, motos, notasFiscaisSaida, vendas } from '@/lib/db/schema'
import { classificarNota, notasDoLote, type CategoriaNota, type Situacao } from '@/lib/notas-emitidas'
import { type ContextoInutilizacao, contextoVazio, decidirInutilizacao, type DecisaoInutilizacao } from '@/lib/notagateway/inutilizacao'
import { contextoDeInutilizacao } from '@/lib/notagateway/inutilizar'

type Executor = Pick<typeof db, 'select'>

export type NotaEmitida = {
  id: string
  grupoId: string
  /** CNPJ que emitiu a nota (#628); nulo se a nota não tem CNPJ gravado. A inutilização decide por ele. */
  cnpjGrupoId: string | null
  numero: string | null
  serie: string | null
  status: string
  categoria: CategoriaNota
  motivoStatus: string | null
  /** Da nota, não do filtro: o diálogo da inutilização mostra o ambiente dela (#597). */
  ambiente: string
  criadoEm: string
  linkDanfe: string | null
  linkXml: string | null
  /** Nulo quando a venda não existe mais (cancelada ou removida; a FK vira nulo, 0144). */
  vendaId: string | null
  /** Da nota, não da venda: sobrevive a ela. */
  vendaNumero: number
  clienteNome: string | null
  chassi: string | null
  dataVenda: string | null
}

/** Teto da lista: a tela não pagina ainda, e um grupo emite poucas centenas de notas por ano. */
export const LIMITE_DA_LISTA = 500

export type FiltroNotas = {
  grupoId: string
  contaId: string | null
  ambiente: 'Producao' | 'Homologacao'
  de: string
  ate: string
  /** Só as notas emitidas por este CNPJ do grupo (#629); sem ele, as do grupo inteiro. */
  cnpjGrupoId?: string
}

// Pede o join com grupos: a Conta é conferida pelo grupo da nota.
function doFiltro(filtro: FiltroNotas) {
  return and(
    eq(notasFiscaisSaida.grupoId, filtro.grupoId),
    eq(notasFiscaisSaida.ambiente, filtro.ambiente),
    filtro.cnpjGrupoId === undefined ? undefined : eq(notasFiscaisSaida.cnpjGrupoId, filtro.cnpjGrupoId),
    sql`${notasFiscaisSaida.criadoEm} >= ${inicioDoDiaBrt(filtro.de).toISOString()}::timestamptz`,
    sql`${notasFiscaisSaida.criadoEm} <= ${fimDoDiaBrt(filtro.ate).toISOString()}::timestamptz`,
    filtro.contaId === null ? undefined : eq(grupos.contaId, filtro.contaId),
  )
}

/**
 * NF de saída do grupo emitidas no período (dias de Brasília, "AAAA-MM-DD"), mais recentes primeiro. `contaId` null só para admin_geral;
 * fora isso, o grupo precisa ser da Conta, conferido na própria consulta.
 */
export async function listarNotasEmitidas(
  filtro: FiltroNotas,
  exec: Executor = db,
  // null: sem teto, para o download do filtro inteiro (#402).
  limite: number | null = LIMITE_DA_LISTA,
): Promise<NotaEmitida[]> {
  const consulta = exec
    .select({
      id: notasFiscaisSaida.id,
      grupoId: notasFiscaisSaida.grupoId,
      cnpjGrupoId: notasFiscaisSaida.cnpjGrupoId,
      numero: notasFiscaisSaida.numero,
      serie: notasFiscaisSaida.serie,
      status: notasFiscaisSaida.status,
      motivoStatus: notasFiscaisSaida.motivoStatus,
      ambiente: notasFiscaisSaida.ambiente,
      criadoEm: notasFiscaisSaida.criadoEm,
      linkDanfe: notasFiscaisSaida.linkDanfe,
      linkXml: notasFiscaisSaida.linkXml,
      vendaId: vendas.id,
      vendaNumero: notasFiscaisSaida.vendaNumero,
      clienteNome: vendas.clienteNome,
      chassi: motos.chassi,
      dataVenda: vendas.dataVenda,
    })
    .from(notasFiscaisSaida)
    .innerJoin(grupos, eq(grupos.id, notasFiscaisSaida.grupoId))
    // LEFT: a #347 vai manter a nota da venda cancelada, com venda_id nulo.
    .leftJoin(vendas, eq(vendas.id, notasFiscaisSaida.vendaId))
    .leftJoin(motos, eq(motos.id, vendas.motoId))
    .where(doFiltro(filtro))
    .orderBy(desc(notasFiscaisSaida.criadoEm))
  const linhas = await (limite === null ? consulta : consulta.limit(limite))

  return linhas.map(l => ({ ...l, criadoEm: l.criadoEm.toISOString(), dataVenda: l.dataVenda?.toISOString() ?? null, categoria: classificarNota(l.status) }))
}

export type NotaEmitidaComInutilizacao = NotaEmitida & { inutilizacao: DecisaoInutilizacao }

const FORA_DO_FILTRO: DecisaoInutilizacao = { tipo: 'nenhuma', erro: 'Nota de outro grupo ou ambiente.' }

/**
 * Situação da inutilização de cada nota da tela (#597), pela mesma decisão do pedido, com o
 * MESMO filtro da lista: nota fora do grupo e do ambiente do filtro não vai ao loader e não
 * mostra nada. Só as recusadas vão ao loader, uma ida ao banco por CNPJ; as demais decidem
 * sem consulta, porque a elegibilidade (status) vem antes da credencial do CNPJ.
 */
export async function anexarSituacaoDeInutilizacao(
  notas: NotaEmitida[], filtro: FiltroNotas, exec: Executor = db,
): Promise<NotaEmitidaComInutilizacao[]> {
  const noFiltro = (n: NotaEmitida) => n.grupoId === filtro.grupoId && n.ambiente === filtro.ambiente
  const recusadasPorCnpj = new Map<string | null, NotaEmitida[]>()
  for (const n of notas.filter(x => noFiltro(x) && x.categoria === 'recusada')) {
    recusadasPorCnpj.set(n.cnpjGrupoId, [...(recusadasPorCnpj.get(n.cnpjGrupoId) ?? []), n])
  }
  // Número ocupado conta dentro do CNPJ da nota: uma ida por CNPJ, na mesma regra do pedido.
  const contexto = new Map<string, ContextoInutilizacao>()
  for (const [cnpjGrupoId, recusadas] of recusadasPorCnpj) {
    for (const [id, ctx] of await contextoDeInutilizacao(exec, { cnpjGrupoId, ambiente: filtro.ambiente }, recusadas)) contexto.set(id, ctx)
  }
  return notas.map(n => ({
    ...n,
    inutilizacao: noFiltro(n) ? decidirInutilizacao(contexto.get(n.id) ?? contextoVazio(n)) : FORA_DO_FILTRO,
  }))
}

/** Notas do download (#402): a lista da tela sem o teto, presa à Conta na consulta, com a seleção aplicada por cima. */
export async function notasParaBaixar(
  filtro: FiltroNotas,
  pedido: { situacao: Situacao; ids: string[] },
  exec: Executor = db,
): Promise<NotaEmitida[]> {
  return notasDoLote(await listarNotasEmitidas(filtro, exec, null), pedido)
}

const contagemVazia = (): Record<CategoriaNota, number> => ({ autorizada: 0, cancelada: 0, recusada: 0, em_andamento: 0, descartada: 0 })

/** Total do filtro por categoria, sem o teto da lista: a tela mostra o total mesmo acima de 500 (#402). */
export async function contarPorCategoria(filtro: FiltroNotas, exec: Executor = db): Promise<Record<CategoriaNota, number>> {
  const linhas = await exec
    .select({ status: notasFiscaisSaida.status, total: sql<number>`count(*)::int` })
    .from(notasFiscaisSaida)
    .innerJoin(grupos, eq(grupos.id, notasFiscaisSaida.grupoId))
    .where(doFiltro(filtro))
    .groupBy(notasFiscaisSaida.status)
  const contagem = contagemVazia()
  for (const l of linhas) contagem[classificarNota(l.status)] += l.total
  return contagem
}

/** A mesma contagem de cada CNPJ do grupo, pelo id da linha, numa consulta só (#629). O CNPJ sem nota no filtro não aparece. */
export async function contarPorCategoriaDeCadaCnpj(filtro: FiltroNotas, exec: Executor = db): Promise<Record<string, Record<CategoriaNota, number>>> {
  const linhas = await exec
    .select({ cnpjGrupoId: notasFiscaisSaida.cnpjGrupoId, status: notasFiscaisSaida.status, total: sql<number>`count(*)::int` })
    .from(notasFiscaisSaida)
    .innerJoin(grupos, eq(grupos.id, notasFiscaisSaida.grupoId))
    .where(doFiltro(filtro))
    .groupBy(notasFiscaisSaida.cnpjGrupoId, notasFiscaisSaida.status)
  const porCnpj: Record<string, Record<CategoriaNota, number>> = {}
  for (const l of linhas) (porCnpj[l.cnpjGrupoId] ??= contagemVazia())[classificarNota(l.status)] += l.total
  return porCnpj
}
