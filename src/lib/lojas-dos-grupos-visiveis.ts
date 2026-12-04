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

export function rotularLojasDosGrupos(linhas: LinhaDaLoja[]) {
  return rotularPorGrupo(linhas).map(l => ({ id: l.id, grupoId: l.grupoId, nome: l.nome }))
}

// Filtro de loja das telas com grupo (spec #463): as opções e a escolha da URL saem daqui.
// Opções: só as ativas do escopo, com o grupo no nome quando há mais de um grupo visível. A URL só escolhe
// entre as opções; sem escolha válida, vale o escopo da tela, que inclui as inativas ("Todas as lojas").
export function filtroDeLoja(linhas: LinhaDaLoja[], escopo: string[], pedidas: string[]) {
  const opcoes = rotularLojasDosGrupos(linhas.filter(l => l.ativa)).filter(l => escopo.includes(l.id))
  const idsOpcoes = opcoes.map(l => l.id)
  const lojaIds = pedidas.length && pedidas.every(id => idsOpcoes.includes(id)) ? pedidas : escopo
  return { opcoes, lojaIds }
}
