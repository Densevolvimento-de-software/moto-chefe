import { getGrupoAtivo, listarLojasDoGrupoAtivo } from '@/lib/grupo'
import { lojaPedidaDoGrupo } from '@/lib/lojas-do-escopo'

/**
 * O recorte que a tela e a impressão do DRE leem do mesmo jeito: o grupo, as lojas e a loja pedida, validada contra
 * a mesma lista. A lista traz as inativas, para uma loja desativada continuar escolhível no mês em que operava (#705).
 */
export async function recorteDoGrupo(
  usuario: Parameters<typeof listarLojasDoGrupoAtivo>[0],
  lojaPedida?: string | null,
) {
  const grupo = await getGrupoAtivo(usuario)
  const lojas = (await listarLojasDoGrupoAtivo(usuario, { somenteAtivas: false }))
    .map(({ id, nome, ativa }) => ({ id, nome, ativa }))
  const lojaIds = lojas.map(l => l.id)
  const lojaAtual = lojaPedidaDoGrupo(lojaIds, lojaPedida)
  const nomeLoja = lojas.find(l => l.id === lojaAtual)?.nome ?? null
  return { grupo, lojas, lojaIds, lojaAtual, nomeLoja }
}
