/** Quem vê e pode usar o "Cancelar venda" (#191); a NF ainda pode recusar, ver travaDoPapel. */
export const PAPEIS_QUE_CANCELAM_VENDA: ReadonlySet<string> = new Set(['admin_geral', 'admin_socio', 'aux_adm'])

/** Recusa do "Cancelar venda" com NF registrada. O número só entra quando é da Conta de quem pergunta (#536). */
export function mensagemVendaComNf(numero: string | null): string {
  return `Esta venda tem NF registrada${numero ? ` (nº ${numero})` : ''}. Cancelar venda com nota fiscal fica com os administradores; fale com o Cesar.`
}

/** A recusa do "Cancelar venda" que depende do papel (#191), ou null se o papel não trava. Sem `numeroVisivel`, o número fica de fora. */
export function travaDoPapel(papel: string, notaFiscalSaida: string | null, numeroVisivel = false): string | null {
  if (papel === 'aux_adm' && notaFiscalSaida) return mensagemVendaComNf(numeroVisivel ? notaFiscalSaida : null)
  return null
}
