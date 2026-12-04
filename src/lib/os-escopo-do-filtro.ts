// Escopo da tela de Ordens de Serviço (#475), sem banco: quem chama passa as lojas já lidas.
import { ehAdminDeLojas } from './vendas-relatorio'

// Quem vê mais de um grupo, ou é sócio/admin (ehAdminDeLojas), tem o filtro de loja com as lojas dos grupos visíveis
// (459, 02/12). Só o não-sócio de um grupo só fica sem filtro de loja.
export function temFiltroDeLoja(papel: string, qtdGrupos: number): boolean {
  return ehAdminDeLojas(papel) || qtdGrupos > 1
}

// Lojas da lista de OS: a escolha do filtro quando ele existe; senão, a própria loja de quem vê um grupo só.
export function lojasDaListaDeOS(temFiltro: boolean, lojaIdsDoFiltro: string[], lojaIdProprio: string | null): string[] {
  if (temFiltro) return lojaIdsDoFiltro
  return lojaIdProprio ? [lojaIdProprio] : []
}

// Mecânicos do filtro: seguem a loja escolhida; sem filtro (aux_adm de um grupo só), vale o grupo inteiro.
export function lojasDosMecanicosDoFiltro(temFiltro: boolean, lojaIdsDoFiltro: string[], lojaIdsDoGrupo: string[]): string[] {
  return temFiltro ? lojaIdsDoFiltro : lojaIdsDoGrupo
}
