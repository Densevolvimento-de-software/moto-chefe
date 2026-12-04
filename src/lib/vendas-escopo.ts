// Casca do escopo de lojas (#505): a regra pura está em vendas-relatorio.ts. Fica aqui, separada,
// porque lê o banco e a tabela da lista importa vendas-relatorio no navegador.
import { listarLojaIdsDoGrupoAtivo, listarLojaIdsDosGruposVisiveis } from '@/lib/grupo'
import { ehAdminDeLojas, lojasPermitidas } from '@/lib/vendas-relatorio'

type Usuario = Parameters<typeof listarLojaIdsDoGrupoAtivo>[0]

// Impressão de vendas: segue o grupo ativo (a confirmar se acompanha a lista de grupos visíveis).
export async function escopoDeLojas(usuario: Usuario): Promise<{ lojaIdsGrupo: string[]; permitidas: string[] }> {
  const lojaIdsGrupo = ehAdminDeLojas(usuario.papel) ? await listarLojaIdsDoGrupoAtivo(usuario) : []
  return { lojaIdsGrupo, permitidas: lojasPermitidas(usuario, lojaIdsGrupo) }
}

// Lista de vendas (#473): admin vê as lojas de todos os grupos que enxerga; os outros, só a própria loja.
export async function escopoDeLojasVisiveis(usuario: Usuario): Promise<{ lojaIdsVisiveis: string[]; permitidas: string[] }> {
  const lojaIdsVisiveis = ehAdminDeLojas(usuario.papel) ? await listarLojaIdsDosGruposVisiveis(usuario) : []
  return { lojaIdsVisiveis, permitidas: lojasPermitidas(usuario, lojaIdsVisiveis) }
}
