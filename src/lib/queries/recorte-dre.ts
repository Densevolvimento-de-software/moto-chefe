import { getGrupoAtivo, listarLojasDoGrupoAtivo } from '@/lib/grupo'
import { lojaPedidaDoGrupo } from '@/lib/lojas-do-escopo'
import { ehLojaCd } from '@/lib/loja-cd'

/**
 * O recorte que a tela e a impressão do DRE leem do mesmo jeito: o grupo, as lojas e a loja pedida, validada contra
 * a mesma lista. A lista traz as inativas, para uma loja desativada continuar escolhível no mês em que operava (#705).
 * O CD fica fora do seletor (`lojas`), mas dentro dos ids e do nome: despesa antiga de loja que virou CD continua no total.
 */
export async function recorteDoGrupo(
  usuario: Parameters<typeof listarLojasDoGrupoAtivo>[0],
  lojaPedida?: string | null,
) {
  const grupo = await getGrupoAtivo(usuario)
  const todas = await listarLojasDoGrupoAtivo(usuario, { somenteAtivas: false, comCd: true })
  const lojas = todas.filter(l => !ehLojaCd(l.tipo)).map(({ id, nome, ativa }) => ({ id, nome, ativa }))
  const lojaIds = todas.map(l => l.id)
  const lojaAtual = lojaPedidaDoGrupo(lojaIds, lojaPedida)
  const nomeLoja = todas.find(l => l.id === lojaAtual)?.nome ?? null
  return { grupo, lojas, lojaIds, lojaAtual, nomeLoja }
}
