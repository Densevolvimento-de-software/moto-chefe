// Filtro de mecânico: os cadastrados (papel de mecânico) nas lojas do escopo e os atribuídos a OS dessas lojas.
// Sozinho cada lado não basta: a OS da loja pode ter mecânico cadastrado em outra loja do grupo.
import { rotularPorGrupo, type LinhaComGrupo } from './lojas-dos-grupos-visiveis'

type MecanicoDoFiltro = { id: string } & LinhaComGrupo

export function mecanicosDasLojas<M extends { lojaId: string | null }>(mecanicos: M[], lojaIds: string[]): M[] {
  return mecanicos.filter(m => m.lojaId !== null && lojaIds.includes(m.lojaId))
}

// Ordem fixa para quem vem repetido (ex.: mecânico sem loja com OS em dois grupos): nome, grupo, id.
const porNomeEGrupo = (x: MecanicoDoFiltro, y: MecanicoDoFiltro) =>
  x.nome.localeCompare(y.nome, 'pt-BR') || x.grupoNome.localeCompare(y.grupoNome, 'pt-BR') || x.grupoId.localeCompare(y.grupoId)

// Quem está nas duas listas sai uma vez, com a linha do cadastro. O rótulo com o grupo depende das pessoas listadas, não
// da visão: sai quando elas são de mais de um grupo, qualquer que seja o papel de quem vê a lista.
export function listaDeMecanicosDoFiltro(cadastrados: MecanicoDoFiltro[], atribuidos: MecanicoDoFiltro[]) {
  const todos = [...cadastrados, ...[...atribuidos].sort(porNomeEGrupo)]
  const unicos = todos.filter((m, i) => todos.findIndex(x => x.id === m.id) === i)
  return rotularPorGrupo(unicos)
    .map(m => ({ id: m.id, nome: m.nome }))
    .sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'))
}
