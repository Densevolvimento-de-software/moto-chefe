// Escopo de lojas das telas de Vendas (#505, #473). A regra pura está em vendas-relatorio.ts; o banco é
// lido por quem chama (listarLojasDaVisao, uma vez por tela). Lista e impressão usam estas funções: o papel
// impresso sai com o mesmo escopo, padrão e filtro que a tela mostra.
import { filtroDeLoja } from '@/lib/lojas-dos-grupos-visiveis'
import { TODAS_AS_LOJAS, ehAdminDeLojas, ehAuxDoGrupoInteiro, lojasDaListaDeVendas, lojasPermitidas } from '@/lib/vendas-relatorio'

type Usuario = { papel: string; lojaId: string | null }
type LojaDaVisao = { id: string; grupoId: string }
type LinhaDaVisao = Parameters<typeof filtroDeLoja>[0][number]

// Sócio, admin e aux_adm veem as lojas dos grupos visíveis: o aux com grupo marcado vê todos eles (459, como na OS).
export function escopoDeLojasVisiveis(usuario: Usuario, lojasDaVisao: LojaDaVisao[]): { lojaIdsVisiveis: string[]; permitidas: string[] } {
  const veTodas = ehAdminDeLojas(usuario.papel) || ehAuxDoGrupoInteiro(usuario.papel)
  const lojaIdsVisiveis = veTodas ? lojasDaVisao.map(l => l.id) : []
  return { lojaIdsVisiveis, permitidas: lojasPermitidas(usuario, lojaIdsVisiveis) }
}

// Padrão do chip sem URL. Quem vê um grupo só fica na própria loja; sócio, admin e o aux com lojas de mais de um
// grupo veem todas, como a lista de OS (459). Sem padrão, vale o escopo inteiro.
export function lojaIdPadraoDaLista(usuario: Usuario, lojasDaVisao: LojaDaVisao[]): string | null {
  if (ehAdminDeLojas(usuario.papel)) return null
  const gruposComLoja = new Set(lojasDaVisao.map(l => l.grupoId)).size
  if (ehAuxDoGrupoInteiro(usuario.papel) && gruposComLoja > 1) return null
  return usuario.lojaId
}

// Filtro de loja das duas telas: a URL escolhe entre as opções; "todas" é o escopo inteiro; sem escolha, vale o padrão.
// Lista e impressão chamam esta mesma função, para o papel impresso sair com o que a lista mostra.
export function filtroDaLojaDeVendas(usuario: Usuario, lojasDaVisao: LinhaDaVisao[], pedidasDaUrl: string[]) {
  const { permitidas } = escopoDeLojasVisiveis(usuario, lojasDaVisao)
  const todas = pedidasDaUrl.includes(TODAS_AS_LOJAS)
  const filtro = filtroDeLoja(lojasDaVisao, permitidas, pedidasDaUrl.filter(id => id !== TODAS_AS_LOJAS))
  const escolhidas = todas ? [TODAS_AS_LOJAS] : filtro.escolhidas
  return {
    opcoes: filtro.opcoes,
    escolhidas,
    lojaIds: lojasDaListaDeVendas(escolhidas, lojaIdPadraoDaLista(usuario, lojasDaVisao), filtro.lojaIds),
  }
}
