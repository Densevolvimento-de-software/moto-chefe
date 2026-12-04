// Pessoas dos grupos visíveis (#471): só a regra de qual grupo cada pessoa recebe e do rótulo,
// sem banco. A consulta fica em @/lib/usuarios-do-grupo.

import { rotuloDoGrupo } from './lojas-dos-grupos-visiveis'

export type GrupoVisivel = { id: string; nome: string }
export type PessoaDaLista = { id: string; nome: string; lojaId: string | null; grupoDaLoja: string | null; gruposAcesso: string[] }

// Grupo da loja primeiro, para a pessoa aparecer uma vez só; sem loja no conjunto, o primeiro
// grupo de grupos_acesso que está no conjunto, em ordem de nome.
function grupoDaPessoa(pessoa: PessoaDaLista, grupos: GrupoVisivel[]): GrupoVisivel | undefined {
  const emOrdemDeNome = [...grupos].sort((a, b) => a.nome.localeCompare(b.nome))
  return emOrdemDeNome.find(g => g.id === pessoa.grupoDaLoja)
    ?? emOrdemDeNome.find(g => pessoa.gruposAcesso.includes(g.id))
}

// Mesma regra de rotularLojasDosGrupos: o grupo entra no nome quando as linhas trazem mais de um.
export function pessoasComGrupo(pessoas: PessoaDaLista[], grupos: GrupoVisivel[]) {
  const atribuidas = pessoas.flatMap(pessoa => {
    const grupo = grupoDaPessoa(pessoa, grupos)
    return grupo ? [{ pessoa, grupo }] : []
  })
  const variosGrupos = new Set(atribuidas.map(a => a.grupo.id)).size > 1
  return atribuidas.map(({ pessoa, grupo }) => ({
    id: pessoa.id, nome: rotuloDoGrupo(pessoa.nome, grupo.nome, variosGrupos), lojaId: pessoa.lojaId, grupoId: grupo.id,
  }))
}
