import { PREFIXO_RECUSA_DA_NG } from './erro-da-ng'

/** Frase que o vendedor lê no lugar do motivo de recusa da NG que a administração gravou (#607, #535). */
export const MENSAGEM_MOTIVO_DA_ADMINISTRACAO = 'A Nota Gateway recusou a nota. Peça à administração.'

/**
 * O texto de recusa da NG gravado pela administração pode ser o corpo cru, com o empresaId (#607), e no texto
 * gravado não dá para separar a lista documentada do corpo. Para o vendedor, esse motivo vira a frase neutra.
 * O motivo gravado pelo próprio vendedor já sai cortado, e o da SEFAZ não tem o prefixo: os dois passam iguais.
 */
export function motivoParaVendedor(motivo: string | null, daAdministracao: boolean): string | null {
  return daAdministracao && motivo?.startsWith(PREFIXO_RECUSA_DA_NG) ? MENSAGEM_MOTIVO_DA_ADMINISTRACAO : motivo
}
