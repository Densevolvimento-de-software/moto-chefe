// Lista de lojas dos grupos visíveis (#463): só a regra do rótulo, sem banco. A consulta
// fica em @/lib/queries/lojas-dos-grupos.

export type LinhaDaLoja = { id: string; nome: string; cidade: string; grupoId: string; grupoNome: string }

// Compara pelo nome do grupo, como antes: trocar por id é decisão de produto (a confirmar).
export function rotularLojasDosGrupos(linhas: LinhaDaLoja[]) {
  const variosGrupos = new Set(linhas.map(l => l.grupoNome)).size > 1
  return linhas.map(l => ({ id: l.id, grupoId: l.grupoId, nome: variosGrupos ? `${l.nome} (${l.grupoNome})` : l.nome }))
}
