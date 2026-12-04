// Lista de lojas dos grupos visíveis (#463): só a regra do rótulo, sem banco. A consulta
// fica em @/lib/queries/lojas-dos-grupos.

export type LinhaDaLoja = { id: string; nome: string; cidade: string; grupoId: string; grupoNome: string; ativa: boolean }

export type LinhaComGrupo = { nome: string; grupoId: string; grupoNome: string }

// Regra única do nome com o grupo, para lojas (#470) e pessoas (#471). Conta por grupoId:
// grupos.nome não é único, então dois grupos de mesmo nome são dois grupos.
export function rotularPorGrupo<L extends LinhaComGrupo>(linhas: L[]) {
  const variosGrupos = new Set(linhas.map(l => l.grupoId)).size > 1
  return linhas.map(l => ({ ...l, nome: variosGrupos ? `${l.nome} (${l.grupoNome})` : l.nome }))
}

export function rotularLojasDosGrupos<L extends LinhaComGrupo & { id: string }>(linhas: L[]) {
  return rotularPorGrupo(linhas).map(l => ({ id: l.id, grupoId: l.grupoId, nome: l.nome }))
}
