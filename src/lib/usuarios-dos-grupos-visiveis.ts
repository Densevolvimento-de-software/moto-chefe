// Pessoas dos grupos visíveis (#471): só a regra de qual grupo cada pessoa recebe e do rótulo,
// sem banco. A consulta fica em @/lib/usuarios-do-grupo.

import { rotularPorGrupo, type LinhaComGrupo } from './lojas-dos-grupos-visiveis'

export type GrupoVisivel = { id: string; nome: string }
export type PessoaDaLista = { id: string; nome: string; lojaId: string | null; grupoDaLoja: string | null; gruposAcesso: string[] }

// Grupo da loja primeiro, para a pessoa aparecer uma vez só; sem loja no conjunto, o primeiro
// grupo de grupos_acesso que está no conjunto, em ordem de nome.
function grupoDaPessoa(pessoa: Pick<PessoaDaLista, 'grupoDaLoja' | 'gruposAcesso'>, gruposEmOrdem: GrupoVisivel[]): GrupoVisivel | undefined {
  return gruposEmOrdem.find(g => g.id === pessoa.grupoDaLoja)
    ?? gruposEmOrdem.find(g => pessoa.gruposAcesso.includes(g.id))
}

// Mecânico com OS (consulta em queries/ordens-servico.ts): a mesma regra acima; sem loja nem grupo visível em
// grupos_acesso, o grupo da loja da OS.
export function grupoDoAtribuido(
  pessoa: Pick<PessoaDaLista, 'grupoDaLoja' | 'gruposAcesso'>,
  grupoDaOS: GrupoVisivel,
  grupos: GrupoVisivel[],
): GrupoVisivel {
  const gruposEmOrdem = [...grupos].sort((a, b) => a.nome.localeCompare(b.nome))
  return grupoDaPessoa(pessoa, gruposEmOrdem) ?? grupoDaOS
}

// Pessoa com o grupo dela e o nome sem rótulo: quem lista decide o rótulo (rotularPessoas).
type PessoaComGrupo = { id: string; lojaId: string | null } & LinhaComGrupo
// gruposIds são todos os grupos visíveis dela: quem não tem loja pode ser escolhido por qualquer um deles no filtro de loja.
type PessoaComGruposIds = PessoaComGrupo & { gruposIds: string[] }

export function pessoasComGrupoSemRotulo(pessoas: PessoaDaLista[], grupos: GrupoVisivel[]): PessoaComGruposIds[] {
  const gruposEmOrdem = [...grupos].sort((a, b) => a.nome.localeCompare(b.nome))
  return pessoas.flatMap(pessoa => {
    const grupo = grupoDaPessoa(pessoa, gruposEmOrdem)
    const gruposIds = gruposEmOrdem
      .filter(g => g.id === pessoa.grupoDaLoja || pessoa.gruposAcesso.includes(g.id))
      .map(g => g.id)
    return grupo ? [{ id: pessoa.id, nome: pessoa.nome, lojaId: pessoa.lojaId, gruposIds, grupoId: grupo.id, grupoNome: grupo.nome }] : []
  })
}

// O grupo entra no nome quando as pessoas desta lista são de mais de um grupo.
export function rotularPessoas(linhas: PessoaComGrupo[]) {
  return rotularPorGrupo(linhas).map(l => ({ id: l.id, nome: l.nome, lojaId: l.lojaId, grupoId: l.grupoId }))
}
