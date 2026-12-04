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

// Nomes das lojas impressas, como na tela (com o grupo quando há mais de um). A tela só rotula as
// ativas: a inativa, que entra pela URL, sai com o nome cru.
export function nomesDasLojasImpressas(lojas: (LinhaComGrupo & { id: string; ativa: boolean })[], lojaIds: string[]): string[] {
  const rotuladas = new Map(rotularLojasDosGrupos(lojas.filter(l => l.ativa)).map(l => [l.id, l.nome]))
  return lojas.filter(l => lojaIds.includes(l.id)).map(l => rotuladas.get(l.id) ?? l.nome)
}

// Grupos das lojas que saem na impressão (não o grupo ativo): o cabeçalho diz o que está no papel.
// Um nome por grupo (pelo id): dois grupos com o mesmo nome aparecem os dois.
export function gruposDasLojasImpressas(lojas: { id: string; grupoId: string; grupoNome: string }[], lojaIds: string[]): string {
  const porGrupo = new Map(lojas.filter(l => lojaIds.includes(l.id)).map(l => [l.grupoId, l.grupoNome]))
  return [...porGrupo.values()].join(', ')
}
