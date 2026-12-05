// Filtro de mecânico: os cadastrados (papel de mecânico) nas lojas do escopo e os atribuídos a OS dessas lojas.
// Sozinho cada lado não basta: a OS da loja pode ter mecânico cadastrado em outra loja do grupo.
import { rotularPorGrupo, type LinhaComGrupo } from './lojas-dos-grupos-visiveis'
import { grupoDoAtribuido, type GrupoVisivel } from './usuarios-dos-grupos-visiveis'

type MecanicoDoFiltro = { id: string } & LinhaComGrupo

type LojaDoEscopo = { id: string; grupoId: string }

// Quem tem loja entra pela loja do escopo; quem não tem loja (só grupos_acesso) entra por qualquer grupo dele no escopo.
export function mecanicosDasLojas<M extends { lojaId: string | null; gruposIds: string[] }>(mecanicos: M[], lojas: LojaDoEscopo[]): M[] {
  return mecanicos.filter(m => m.lojaId !== null
    ? lojas.some(l => l.id === m.lojaId)
    : lojas.some(l => m.gruposIds.includes(l.grupoId)))
}

// Sem loja escolhida (grupo inteiro), a consulta já trouxe quem é do grupo pela regra da dev: loja do grupo ou grupo em
// grupos_acesso, dentro da Conta. Refiltrar pela loja do cadastro tirava quem tem loja em outro grupo. Com loja escolhida, vale a loja.
export function cadastradosDoFiltro<M extends { lojaId: string | null; gruposIds: string[] }>(
  cadastrados: M[],
  lojasEscolhidas: LojaDoEscopo[] | null,
): M[] {
  return lojasEscolhidas === null ? cadastrados : mecanicosDasLojas(cadastrados, lojasEscolhidas)
}

// Linha da consulta de atribuídos a OS: as colunas, sem o grupo decidido (quem decide é atribuidosComGrupo).
export type AtribuidoDaOS = {
  id: string
  nome: string
  grupoDaLoja: string | null
  grupoDaLojaNome: string | null
  gruposAcesso: string[]
  grupoDaOSId: string
  grupoDaOSNome: string
}

// O grupo da loja do cadastro sai mesmo fora da visão de quem lista: a consulta já o limita à Conta.
export function atribuidosComGrupo(linhas: AtribuidoDaOS[], grupos: GrupoVisivel[]): MecanicoDoFiltro[] {
  return linhas.map(l => {
    const doCadastro = l.grupoDaLoja && l.grupoDaLojaNome ? [{ id: l.grupoDaLoja, nome: l.grupoDaLojaNome }] : []
    const grupo = grupoDoAtribuido(l, { id: l.grupoDaOSId, nome: l.grupoDaOSNome }, [...doCadastro, ...grupos])
    return { id: l.id, nome: l.nome, grupoId: grupo.id, grupoNome: grupo.nome }
  })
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
