// Casca do escopo de lojas (#505, #473): a regra pura está em vendas-relatorio.ts. Fica aqui, separada,
// porque lê o banco e a tabela da lista importa vendas-relatorio no navegador.
// Lista e impressão usam esta função: o papel impresso sai com o mesmo escopo que a tela mostra.
import { listarLojaIdsDaVisao } from '@/lib/grupo'
import { ehAdminDeLojas, lojasPermitidas } from '@/lib/vendas-relatorio'

type Usuario = Parameters<typeof listarLojaIdsDaVisao>[0]

export async function escopoDeLojasVisiveis(usuario: Usuario): Promise<{ lojaIdsVisiveis: string[]; permitidas: string[] }> {
  const lojaIdsVisiveis = ehAdminDeLojas(usuario.papel) ? await listarLojaIdsDaVisao(usuario) : []
  return { lojaIdsVisiveis, permitidas: lojasPermitidas(usuario, lojaIdsVisiveis) }
}
