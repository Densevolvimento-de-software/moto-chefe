import { and, asc, eq, inArray } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, lojas } from '@/lib/db/schema'
import type { LinhaDaLoja } from '@/lib/lojas-dos-grupos-visiveis'

type Exec = Pick<typeof db, 'select'>

// Única consulta das lojas ativas dos grupos visíveis: a lista da tela de usuários e o seletor de empresa usam esta.
export async function lojasAtivasDosGrupos(gruposIds: string[], exec: Exec = db): Promise<LinhaDaLoja[]> {
  if (gruposIds.length === 0) return []
  return exec
    .select({ id: lojas.id, nome: lojas.nome, cidade: lojas.cidade, grupoId: lojas.grupoId, grupoNome: grupos.nome })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(and(inArray(lojas.grupoId, gruposIds), eq(lojas.ativa, true)))
    .orderBy(asc(grupos.nome), asc(lojas.nome))
}
