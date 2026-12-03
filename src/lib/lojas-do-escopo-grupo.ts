import { listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { escopoDeLojas, veEGrupoInteiro } from '@/lib/lojas-do-escopo'

type Usuario = Parameters<typeof listarLojaIdsDoGrupoAtivo>[0]

/** Casca: lê as lojas do grupo ativo só quando o papel vê o grupo inteiro. */
export async function lojasDoUsuario(usuario: Usuario, lojaPedida?: string): Promise<string[]> {
  const doGrupo = veEGrupoInteiro(usuario.papel) ? await listarLojaIdsDoGrupoAtivo(usuario) : []
  return escopoDeLojas(usuario, doGrupo, lojaPedida)
}
