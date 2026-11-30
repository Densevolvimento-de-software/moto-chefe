import { randomBytes } from 'node:crypto'

/**
 * Segredo aleatório para link público ou `state` de OAuth, em base64url (cabe em URL sem escapar).
 * 32 bytes por padrão: o link de assinatura e o de adesão são a credencial de quem entra.
 */
export function gerarTokenPublico(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

/**
 * Código do link de avaliação de atendimento: 16 bytes (128 bits), 22 caracteres. Vai por
 * mensagem, não é digitado nem gravado em tag, então não precisa do alfabeto curto das placas.
 */
export function gerarCodigoAvaliacao(): string {
  return gerarTokenPublico(16)
}

export function codigoAvaliacaoValido(codigo: string): boolean {
  return /^[A-Za-z0-9_-]{22}$/.test(codigo)
}
