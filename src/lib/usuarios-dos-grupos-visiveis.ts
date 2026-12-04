// Pessoas dos grupos visíveis (#471): só a regra de qual grupo cada pessoa recebe e do rótulo,
// sem banco. A consulta fica em @/lib/usuarios-do-grupo.

import { rotularPorGrupo } from './lojas-dos-grupos-visiveis'

export type GrupoVisivel = { id: string; nome: string }
export type PessoaDaLista = { id: string; nome: string; lojaId: string | null; grupoDaLoja: string | null; gruposAcesso: string[] }

// Grupo da loja primeiro, para a pessoa aparecer uma vez só; sem loja no conjunto, o primeiro
// grupo de grupos_acesso que está no conjunto, em ordem de nome.
function grupoDaPessoa(pessoa: PessoaDaLista, gruposEmOrdem: GrupoVisivel[]): GrupoVisivel | undefined {
  return gruposEmOrdem.find(g => g.id === pessoa.grupoDaLoja)
    ?? gruposEmOrdem.find(g => pessoa.gruposAcesso.includes(g.id))
}

// Pessoa com o grupo dela e o nome sem rótulo: quem lista decide o rótulo (rotularPessoas).
export type PessoaComGrupo = { id: string; nome: string; lojaId: string | null; grupoId: string; grupoNome: string }

export function pessoasComGrupoCrua(pessoas: PessoaDaLista[], grupos: GrupoVisivel[]): PessoaComGrupo[] {
  const gruposEmOrdem = [...grupos].sort((a, b) => a.nome.localeCompare(b.nome))
  return pessoas.flatMap(pessoa => {
    const grupo = grupoDaPessoa(pessoa, gruposEmOrdem)
    return grupo ? [{ id: pessoa.id, nome: pessoa.nome, lojaId: pessoa.lojaId, grupoId: grupo.id, grupoNome: grupo.nome }] : []
  })
}

// O grupo entra no nome quando as pessoas desta lista são de mais de um grupo.
export function rotularPessoas(linhas: PessoaComGrupo[]) {
  return rotularPorGrupo(linhas).map(l => ({ id: l.id, nome: l.nome, lojaId: l.lojaId, grupoId: l.grupoId }))
}

export function pessoasComGrupo(pessoas: PessoaDaLista[], grupos: GrupoVisivel[]) {
  return rotularPessoas(pessoasComGrupoCrua(pessoas, grupos))
}
