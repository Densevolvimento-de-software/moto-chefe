// Mecânicos cadastrados nas lojas do escopo. Sozinho não basta: a OS da loja pode ter mecânico cadastrado em outra
// loja do grupo (ver juntaMecanicos).
import { rotulo, variosGruposEm } from './lojas-dos-grupos-visiveis'

export function mecanicosDasLojas<M extends { lojaId: string | null }>(mecanicos: M[], lojaIds: string[]): M[] {
  return mecanicos.filter(m => m.lojaId !== null && lojaIds.includes(m.lojaId))
}

// Os cadastrados nas lojas e os atribuídos a OS delas, sem repetir e em ordem de nome.
export function juntaMecanicos<A extends { id: string; nome: string }, B extends { id: string; nome: string }>(a: A[], b: B[]): (A | B)[] {
  const todos: (A | B)[] = [...a, ...b]
  return todos
    .filter((m, i) => todos.findIndex(x => x.id === m.id) === i)
    .sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'))
}

// Atribuídos a OS levam o grupo do próprio mecânico; o rótulo aparece quando os grupos das pessoas da visão são mais de um (a regra dos cadastrados).
export function rotulaAtribuidos<M extends { nome: string; grupoNome: string }>(mecanicos: M[], grupoIdsDaVisao: string[]): M[] {
  const variosGrupos = variosGruposEm(grupoIdsDaVisao)
  return mecanicos.map(m => ({ ...m, nome: rotulo(m.nome, m.grupoNome, variosGrupos) }))
}
