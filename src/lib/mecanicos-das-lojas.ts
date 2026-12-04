// Mecânicos cadastrados nas lojas do escopo. Sozinho não basta: a OS da loja pode ter mecânico cadastrado em outra
// loja do grupo (ver juntaMecanicos).
export function mecanicosDasLojas<M extends { lojaId: string | null }>(mecanicos: M[], lojaIds: string[]): M[] {
  return mecanicos.filter(m => m.lojaId !== null && lojaIds.includes(m.lojaId))
}

// Os cadastrados nas lojas e os atribuídos a OS delas, sem repetir e em ordem de nome.
export function juntaMecanicos<A extends { id: string; nome: string }, B extends { id: string; nome: string }>(a: A[], b: B[]): (A | B)[] {
  const vistos = new Set(a.map(m => m.id))
  return [...a, ...b.filter(m => !vistos.has(m.id))].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR'))
}
