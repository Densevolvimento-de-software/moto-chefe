'use server'
import { and, eq } from 'drizzle-orm'
import { getUsuarioLogado } from '@/lib/auth'
import { db } from '@/lib/db'
import { lojas } from '@/lib/db/schema'
import { getGrupoAtivo } from '@/lib/grupo'
import { lojasDoEscopoDoUsuario, podeAtualizarFabricaApi } from '@/lib/fabrica-api/escopo-e-formulario'
import { sincronizarLojasFabricaApi, type ResultadoFabricaApiLoja } from '@/lib/fabrica-api/por-loja'

/**
 * Lê agora a API da fábrica das lojas do usuário (admin e sócio: o grupo ativo; aux_adm: a própria loja).
 * Não recebe loja da tela: o escopo sai do login e do grupo ativo.
 */
export async function atualizarFabricaApiAction(): Promise<ResultadoFabricaApiLoja[]> {
  const u = await getUsuarioLogado()
  if (!podeAtualizarFabricaApi(u.papel)) throw new Error('Sem permissão')

  const grupo = await getGrupoAtivo(u)
  const doGrupo = await db.select({ id: lojas.id }).from(lojas)
    .where(and(eq(lojas.grupoId, grupo.id), eq(lojas.ativa, true)))
  return sincronizarLojasFabricaApi(lojasDoEscopoDoUsuario(u, doGrupo))
}
