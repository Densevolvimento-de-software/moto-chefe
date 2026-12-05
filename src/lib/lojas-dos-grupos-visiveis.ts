// Regras puras das lojas dos grupos visíveis (#463): o rótulo com o grupo e o filtro de loja. Sem banco;
// a consulta fica em @/lib/queries/lojas-dos-grupos.

import { escolhidasDaLista } from './escolha-na-lista'

export type LinhaDaLoja = { id: string; nome: string; cidade: string; grupoId: string; grupoNome: string; ativa: boolean }

export type LinhaComGrupo = { nome: string; grupoId: string; grupoNome: string }

// Conta por grupoId: grupos.nome não é único, então dois grupos de mesmo nome são dois grupos.
function variosGruposEm(grupoIds: string[]) {
  return new Set(grupoIds).size > 1
}

function rotulo(nome: string, grupoNome: string, variosGrupos: boolean) {
  return variosGrupos ? `${nome} (${grupoNome})` : nome
}

// Regra única do nome com o grupo, para lojas (#470) e pessoas (#471). Mais de um grupo entre as linhas: o nome
// leva o grupo entre parênteses; o formato fica em rotulo.
export function rotularPorGrupo<L extends LinhaComGrupo>(linhas: L[]) {
  const variosGrupos = variosGruposEm(linhas.map(l => l.grupoId))
  return linhas.map(l => ({ ...l, nome: rotulo(l.nome, l.grupoNome, variosGrupos) }))
}

export function rotularLojasDosGrupos(linhas: LinhaDaLoja[]) {
  return rotularPorGrupo(linhas).map(l => ({ id: l.id, grupoId: l.grupoId, nome: l.nome }))
}

// Nome que a impressão mostra para cada loja escolhida: o mesmo da tela (histórias 38 e 39 da #463).
// As opções da tela já vêm com o grupo quando a tela rotula com grupo. Loja que não é opção (inativa, que a URL
// leva para "Todas as lojas") sai com o nome cru: a tela não a rotula.
export function nomesDasLojasImpressas(lojas: { id: string; nome: string }[], lojaIds: string[], opcoesDaTela: { id: string; nome: string }[]): string[] {
  const daTela = new Map(opcoesDaTela.map(o => [o.id, o.nome]))
  return lojas.filter(l => lojaIds.includes(l.id)).map(l => daTela.get(l.id) ?? l.nome)
}

// Grupos das lojas que saem na impressão (não o grupo ativo): o cabeçalho diz o que está no papel.
// Um nome por grupo (pelo id): dois grupos com o mesmo nome aparecem os dois.
export function gruposDasLojasImpressas(lojas: { id: string; grupoId: string; grupoNome: string }[], lojaIds: string[]): string {
  const porGrupo = new Map(lojas.filter(l => lojaIds.includes(l.id)).map(l => [l.grupoId, l.grupoNome]))
  return [...porGrupo.values()].join(', ')
}

// Filtro de loja das telas com grupo (spec #463): as opções, a escolha da URL e as lojas da consulta saem daqui.
// Opções: só as ativas do escopo; o grupo entra no nome quando a lista tem lojas de mais de um grupo (história 38).
// A URL só escolhe entre as opções. Escolha inválida vira [] (a tela mostra o padrão), e "Todas as lojas" são as
// opções: loja inativa nunca entra nelas (decisão do Luis, 04/12).
export function filtroDeLoja(linhas: LinhaDaLoja[], escopo: string[], pedidas: string[]) {
  const opcoes = rotularLojasDosGrupos(linhas.filter(l => l.ativa && escopo.includes(l.id)))
  const idsOpcoes = opcoes.map(l => l.id)
  const escolhidas = escolhidasDaLista(pedidas, idsOpcoes)
  return { opcoes, escolhidas, lojaIds: escolhidas.length ? escolhidas : idsOpcoes }
}
