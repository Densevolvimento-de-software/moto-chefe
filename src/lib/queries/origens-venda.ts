import { db } from '@/lib/db'
import { grupos, origensVenda } from '@/lib/db/schema'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { OrigemParaValidar } from '@/lib/origem-venda'
import { origensPorLoja } from '@/lib/origens-por-loja'

export type OrigemParaEscolher = {
  id: string
  nome: string
  tipo: string
  pedeDetalhe: boolean
  grupoId: string
}

/** Ativas dos grupos dados, só da Conta: origem de grupo de outra Conta não entra, mesmo com o id na visão. */
export async function listarOrigensAtivasDeGrupos(
  gruposIds: string[],
  contaId: string,
  exec: Pick<typeof db, 'select'> = db,
): Promise<OrigemParaEscolher[]> {
  if (gruposIds.length === 0) return []
  return exec
    .select({
      id: origensVenda.id,
      nome: origensVenda.nome,
      tipo: origensVenda.tipo,
      pedeDetalhe: origensVenda.pedeDetalhe,
      grupoId: origensVenda.grupoId,
    })
    .from(origensVenda)
    .innerJoin(grupos, eq(grupos.id, origensVenda.grupoId))
    .where(and(inArray(origensVenda.grupoId, gruposIds), eq(grupos.contaId, contaId), eq(origensVenda.ativo, true)))
    .orderBy(asc(origensVenda.tipo), asc(origensVenda.ordem), asc(origensVenda.nome))
}

/** O que o select da venda mostra: só as ativas do grupo, agrupáveis por tipo. */
export async function listarOrigensAtivasDoGrupo(grupoId: string): Promise<OrigemParaEscolher[]> {
  const [grupo] = await db.select({ contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  return grupo ? listarOrigensAtivasDeGrupos([grupoId], grupo.contaId) : []
}

/**
 * Tudo que `validarOrigemVenda` precisa saber sobre a origem que o formulário mandou.
 * Procura só na Conta: origem de outra Conta some como id inexistente (mesma resposta).
 */
export async function buscarOrigemParaValidar(
  origemId: string | null | undefined,
  contaId: string,
): Promise<OrigemParaValidar | undefined> {
  if (!origemId) return undefined
  const [origem] = await db
    .select({
      id: origensVenda.id,
      ativo: origensVenda.ativo,
      grupoId: origensVenda.grupoId,
      pedeDetalhe: origensVenda.pedeDetalhe,
    })
    .from(origensVenda)
    .innerJoin(grupos, eq(grupos.id, origensVenda.grupoId))
    .where(and(eq(origensVenda.id, origemId), eq(grupos.contaId, contaId)))
    .limit(1)
  return origem
}

/** Catálogo de cada loja da lista: o do grupo dela (ver origensPorLoja). Uma consulta só, dentro da Conta. */
export async function origensPorLojaDaVisao(
  lojas: { id: string; grupoId: string }[],
  contaId: string,
  exec: Pick<typeof db, 'select'> = db,
): Promise<Record<string, OrigemParaEscolher[]>> {
  const gruposIds = [...new Set(lojas.map(l => l.grupoId))]
  const origens = await listarOrigensAtivasDeGrupos(gruposIds, contaId, exec)
  return origensPorLoja(origens, lojas)
}

/** O catálogo inteiro do grupo, para o Admin — inclui as desativadas. */
export async function listarOrigensDoGrupo(grupoId: string) {
  return db
    .select()
    .from(origensVenda)
    .where(eq(origensVenda.grupoId, grupoId))
    .orderBy(asc(origensVenda.tipo), asc(origensVenda.ordem), asc(origensVenda.nome))
}
