// Casca do escopo de lojas (#505): a regra pura está em vendas-relatorio.ts. Fica aqui, separada,
// porque lê o banco e a tabela da lista importa vendas-relatorio no navegador.
import { listarLojaIdsDoGrupoAtivo } from '@/lib/grupo'
import { ehAdminDeLojas, lojasPermitidas } from '@/lib/vendas-relatorio'

type Usuario = Parameters<typeof listarLojaIdsDoGrupoAtivo>[0]

export async function escopoDeLojas(usuario: Usuario): Promise<{ lojaIdsGrupo: string[]; permitidas: string[] }> {
  const lojaIdsGrupo = ehAdminDeLojas(usuario.papel) ? await listarLojaIdsDoGrupoAtivo(usuario) : []
  return { lojaIdsGrupo, permitidas: lojasPermitidas(usuario, lojaIdsGrupo) }
}
