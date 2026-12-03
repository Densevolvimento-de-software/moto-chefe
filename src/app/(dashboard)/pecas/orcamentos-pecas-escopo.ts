// Quem vê quais orçamentos (#421). A lista e o reabrir usam só estas duas funções, para a regra de Conta, de loja e de
// vigência não ficar em duas cópias. A casca lê o banco (grupo ativo e lojas do grupo); a regra fica em orcamento-pecas-lista.
import { and, eq, gte, inArray, type SQL } from 'drizzle-orm'
import type { getUsuarioLogado } from '@/lib/auth'
import { orcamentosPecas } from '@/lib/db/schema'
import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { lojasVisiveis } from '@/lib/orcamento-pecas-lista'
import { inicioDaVigencia } from '@/lib/orcamento-pecas-prazo'
import { escolheLojaDoEstoque } from './papeis'

export type Usuario = Awaited<ReturnType<typeof getUsuarioLogado>>
export type Escopo = { grupoId: string; lojaIds: string[] }

/** Null quando o usuário não vê nenhuma loja do grupo ativo: quem chama responde como se não houvesse nada. */
export async function escopoDoUsuario(usuario: Usuario): Promise<Escopo | null> {
  const grupo = await getGrupoAtivo(usuario)
  const lojaIds = lojasVisiveis(escolheLojaDoEstoque(usuario.papel), usuario.lojaId, await listarLojaIdsDoGrupoAtivo(usuario))
  return lojaIds.length === 0 ? null : { grupoId: grupo.id, lojaIds }
}

/** Do grupo, das lojas do escopo e vigente (última alteração dentro dos 7 dias). Vale na consulta, antes da rotina de exclusão (3d). */
export function condicaoDoEscopo(escopo: Escopo, hoje: string): SQL | undefined {
  return and(
    eq(orcamentosPecas.grupoId, escopo.grupoId),
    inArray(orcamentosPecas.lojaId, [...escopo.lojaIds]),
    gte(orcamentosPecas.alteradoEm, inicioDaVigencia(hoje)),
  )
}
