// O CD (loja do tipo 'cd') só recebe, monta e transfere motos (ADR-0030): não tem CNPJ, e venda, reserva ou
// lançamento nele ficariam sem empresa para o contrato, a NF e a DRE. Puro, sem banco, para a tela e o servidor
// decidirem pela mesma função, como em loja-galpao.ts.
export const FRASE_CD_SO_MOTO = 'O CD só recebe, monta e transfere motos. Use uma loja.'

// Moto com reserva, pedido ou venda em andamento que alguém tenta mandar ao CD: a frase fala do estado da moto, não do CD.
export const FRASE_MOTO_COM_VENDA_NAO_VAI_AO_CD = 'Moto com reserva ou venda em andamento não vai para o CD. Resolva antes de transferir.'

// Valor de lojas.tipo do CD (o CHECK lojas_tipo_check do banco aceita só 'loja' e 'cd'): consulta SQL usa esta constante.
export const TIPO_CD = 'cd'

export function ehLojaCd(tipo: string | null | undefined): boolean {
  return tipo === TIPO_CD
}
