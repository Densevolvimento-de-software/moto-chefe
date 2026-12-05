// Escopo de lojas das telas de Vendas (#505, #473). A regra pura está em vendas-relatorio.ts; o banco é
// lido por quem chama (listarLojasDaVisao, uma vez por tela). Lista e impressão usam estas funções: o papel
// impresso sai com o mesmo escopo, padrão e filtro que a tela mostra.
import { filtroDeLoja } from '@/lib/lojas-dos-grupos-visiveis'
import { TODAS_AS_LOJAS, ehAdminDeLojas, lojasDaListaDeVendas, lojasPermitidas, veTodasAsLojas } from '@/lib/vendas-relatorio'

type Usuario = { papel: string; lojaId: string | null }
type LinhaDaVisao = Parameters<typeof filtroDeLoja>[0][number]

// Padrão do chip sem URL: o aux_adm começa na própria loja, com ou sem grupo marcado; ampliar é escolha no chip (459).
// Sócio e admin não têm padrão: vale o escopo inteiro.
export function lojaIdPadraoDaLista(usuario: Usuario): string | null {
  return ehAdminDeLojas(usuario.papel) ? null : usuario.lojaId
}

// Lojas que a pessoa pode ver na lista: as da visão para quem vê o escopo inteiro; a própria loja para os outros.
export function permitidasDaVisao(usuario: Usuario, lojasDaVisao: LinhaDaVisao[]): string[] {
  return lojasPermitidas(usuario, lojasDaVisao.map(l => l.id))
}

// Filtro de loja das duas telas: a URL escolhe entre as opções; "todas" só vale para quem vê o escopo inteiro
// (veTodasAsLojas); sem escolha, vale o padrão. Lista e impressão chamam esta mesma função.
export function filtroDaLojaDeVendas(usuario: Usuario, lojasDaVisao: LinhaDaVisao[], pedidasDaUrl: string[]) {
  const padrao = lojaIdPadraoDaLista(usuario)
  const permitidas = permitidasDaVisao(usuario, lojasDaVisao)
  const todas = veTodasAsLojas(usuario.papel) && pedidasDaUrl.includes(TODAS_AS_LOJAS)
  const filtro = filtroDeLoja(lojasDaVisao, permitidas, pedidasDaUrl.filter(id => id !== TODAS_AS_LOJAS), padrao)
  const escolhidas = todas ? [TODAS_AS_LOJAS] : filtro.escolhidas
  return {
    opcoes: filtro.opcoes,
    escolhidas,
    lojaIds: lojasDaListaDeVendas(escolhidas, padrao, filtro.lojaIds),
  }
}
