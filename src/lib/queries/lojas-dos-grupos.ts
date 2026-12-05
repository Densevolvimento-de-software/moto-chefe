import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas } from '@/lib/db/schema'
import type { LinhaDaLoja } from '@/lib/lojas-dos-grupos-visiveis'

type Exec = Pick<typeof db, 'select'>

// Única consulta das lojas dos grupos: a lista de usuários, o seletor de empresa e as telas com filtro de grupo.
// Só as ativas, salvo incluirInativas: vendas e estoque seguem a loja mesmo depois de desativada.
// contaId, quando dado, limita a consulta aos grupos dessa Conta (AGENTS: Conta dentro da consulta).
export async function lojasDosGrupos(
  gruposIds: string[],
  opts: { incluirInativas?: boolean; contaId?: string } = {},
  exec: Exec = db,
): Promise<LinhaDaLoja[]> {
  if (gruposIds.length === 0) return []
  return exec
    .select({ id: lojas.id, nome: lojas.nome, cidade: lojas.cidade, grupoId: lojas.grupoId, grupoNome: grupos.nome, ativa: lojas.ativa })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(
      inArray(lojas.grupoId, gruposIds),
      opts.incluirInativas ? undefined : eq(lojas.ativa, true),
      opts.contaId ? eq(grupos.contaId, opts.contaId) : undefined,
    ))
    .orderBy(asc(grupos.nome), asc(lojas.nome))
}
