// O CD (loja do tipo 'cd') só recebe, monta e transfere motos (ADR-0030): não tem CNPJ, e venda, reserva ou
// lançamento nele ficariam sem empresa para o contrato, a NF e a DRE. Puro, sem banco, para a tela e o servidor
// decidirem pela mesma função, como em loja-galpao.ts.
export const FRASE_CD_SO_MOTO = 'O CD só recebe, monta e transfere motos. Use uma loja.'

export function ehLojaCd(tipo: string | null | undefined): boolean {
  return tipo === 'cd'
}
