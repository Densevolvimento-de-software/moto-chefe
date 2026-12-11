/**
 * A PagueVeloz não devolve se a venda foi crédito ou débito — a informação só
 * existe no texto do cupom fiscal ("VISA CREDITO 15x", "MASTERCARD DEBITO").
 * Quando o cupom não vem, a única pista é a quantidade de parcelas.
 *
 * Errar aqui troca o rótulo da transação; não muda o valor nem o casamento com
 * a venda, que é feito por valor e data.
 */
export function tipoDoCupom(cupom: string | null | undefined, parcelas: number): 'credito' | 'debito' {
  const texto = (cupom ?? '').toUpperCase()
  if (texto.includes('DEBITO')) return 'debito'
  if (texto.includes('CREDITO')) return 'credito'
  return parcelas > 1 ? 'credito' : 'debito'
}
