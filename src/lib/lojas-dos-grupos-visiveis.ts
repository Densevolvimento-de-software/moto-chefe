// Regras puras das lojas dos grupos visíveis (#463): o rótulo com o grupo e o filtro de loja. Sem banco;
// a consulta fica em @/lib/queries/lojas-dos-grupos.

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

// Nomes das lojas impressas: o grupo entra no nome quando o papel tem lojas de mais de um grupo (história 38).
// Conta só as lojas que saem no papel, não todas as visíveis.
export function nomesDasLojasImpressas(lojas: (LinhaComGrupo & { id: string })[], lojaIds: string[]): string[] {
  return rotularLojasDosGrupos(lojas.filter(l => lojaIds.includes(l.id))).map(l => l.nome)
}

// Grupos das lojas que saem na impressão (não o grupo ativo): o cabeçalho diz o que está no papel.
// Um nome por grupo (pelo id): dois grupos com o mesmo nome aparecem os dois.
export function gruposDasLojasImpressas(lojas: { id: string; grupoId: string; grupoNome: string }[], lojaIds: string[]): string {
  const porGrupo = new Map(lojas.filter(l => lojaIds.includes(l.id)).map(l => [l.grupoId, l.grupoNome]))
  return [...porGrupo.values()].join(', ')
}

// Filtro de loja das telas com grupo (spec #463): as opções, a escolha da URL e as lojas da consulta saem daqui.
// Opções: só as ativas do escopo; o grupo entra no nome quando a lista tem lojas de mais de um grupo (história 38).
// A URL só escolhe entre as opções. Escolha inválida vira [] (a tela mostra o padrão) e a consulta usa o escopo,
// que inclui as inativas ("Todas as lojas").
export function filtroDeLoja(linhas: LinhaDaLoja[], escopo: string[], pedidas: string[]) {
  const opcoes = rotularLojasDosGrupos(linhas.filter(l => l.ativa && escopo.includes(l.id)))
  const idsOpcoes = opcoes.map(l => l.id)
  const escolhidas = pedidas.length && pedidas.every(id => idsOpcoes.includes(id)) ? pedidas : []
  return { opcoes, escolhidas, lojaIds: escolhidas.length ? escolhidas : escopo }
}
