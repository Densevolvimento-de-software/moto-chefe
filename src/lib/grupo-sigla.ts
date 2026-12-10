// Sigla do grupo (#691): o seletor de empresa mostra a sigla no lugar do texto da cidade.
export const LIMITE_SIGLA = 6

/** Aparada e em maiúsculas; vazia vira null (sem sigla, o seletor segue com o texto de hoje). */
export function normalizarSigla(bruta: string | null | undefined): string | null {
  return bruta?.trim().toUpperCase() || null
}
