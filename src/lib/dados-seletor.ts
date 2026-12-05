// Dados do seletor de empresa (#517): parte SÓ dos grupos que o usuário já pode ver
// (listarGruposVisiveis). Nenhuma consulta daqui alcança grupo fora dessa lista.
import { db } from '@/lib/db'
import type { GrupoDoSeletor } from '@/lib/blocos-seletor'
import { lojasAtivasDosGrupos } from '@/lib/queries/lojas-dos-grupos'

type Executor = Pick<typeof db, 'select'>
type GrupoVisivel = { id: string; nome: string; cor: string | null; contaId: string; cnpj: string; cidadeSede: string | null }

export async function gruposParaOSeletor(
  visiveis: GrupoVisivel[],
  contas: Map<string, string>,
  exec: Executor = db,
): Promise<GrupoDoSeletor[]> {
  const ids = visiveis.map(g => g.id)
  // Lojas ativas, para a busca; sem cidade da sede, vale a da primeira loja (em ordem de nome).
  const cidades = new Map<string, string>()
  const nomesLojas = new Map<string, string[]>()
  const linhas = await lojasAtivasDosGrupos(ids, exec)
  for (const l of linhas) {
    if (!cidades.has(l.grupoId)) cidades.set(l.grupoId, l.cidade)
    nomesLojas.set(l.grupoId, [...(nomesLojas.get(l.grupoId) ?? []), l.nome])
  }
  return visiveis.map(g => ({
    id: g.id, nome: g.nome, cor: g.cor, contaId: g.contaId, contaNome: contas.get(g.contaId) ?? '',
    cidade: g.cidadeSede || cidades.get(g.id) || null, cnpj: g.cnpj, lojas: nomesLojas.get(g.id) ?? [],
  }))
}
