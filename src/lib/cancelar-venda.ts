/** Quem vê e pode usar o "Cancelar venda" (#191); a NF ainda pode recusar, ver travaDoPapel. */
export const PAPEIS_QUE_CANCELAM_VENDA: ReadonlySet<string> = new Set(['admin_geral', 'admin_socio', 'aux_adm'])

/** Recusa do "Cancelar venda" com NF registrada. O número só entra quando é da Conta de quem pergunta (#536). */
export function mensagemVendaComNf(numero: string | null): string {
  return `Esta venda tem NF registrada${numero ? ` (nº ${numero})` : ''}. Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.`
}

/**
 * A recusa do "Cancelar venda" que depende do papel (#191), ou null se o papel não trava. Sem `numeroVisivel`, o número fica de fora.
 * `nfDevolvida`: a NF da venda é a de produção devolvida que liberou o cancelamento (#713), então não trava.
 */
export function travaDoPapel(papel: string, notaFiscalSaida: string | null, numeroVisivel = false, nfDevolvida = false): string | null {
  if (papel === 'aux_adm' && notaFiscalSaida && !nfDevolvida) return mensagemVendaComNf(numeroVisivel ? notaFiscalSaida : null)
  return null
}
