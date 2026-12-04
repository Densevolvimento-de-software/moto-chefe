// Escopo de lojas das telas de Vendas (#505, #473). A regra pura está em vendas-relatorio.ts; o banco é
// lido por quem chama (listarLojasDaVisao, uma vez por tela). Lista e impressão usam esta função: o papel
// impresso sai com o mesmo escopo que a tela mostra.
import { ehAdminDeLojas, ehAuxDoGrupoInteiro, lojasPermitidas } from '@/lib/vendas-relatorio'

type Usuario = { papel: string; lojaId: string | null }
type LojaDaVisao = { id: string; grupoId: string }

// aux_adm recebe só as lojas do grupo ativo, não a visão inteira (459, 02/12).
export function escopoDeLojasVisiveis(usuario: Usuario, lojasDaVisao: LojaDaVisao[], grupoAtivoId: string): { lojaIdsVisiveis: string[]; permitidas: string[] } {
  const lojaIdsVisiveis = ehAdminDeLojas(usuario.papel) ? lojasDaVisao.map(l => l.id)
    : ehAuxDoGrupoInteiro(usuario.papel) ? lojasDaVisao.filter(l => l.grupoId === grupoAtivoId).map(l => l.id)
    : []
  return { lojaIdsVisiveis, permitidas: lojasPermitidas(usuario, lojaIdsVisiveis) }
}
