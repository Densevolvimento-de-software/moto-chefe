import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// AES-256-GCM porque o que é guardado aqui é certificado digital: além de
// secreto, precisa ser à prova de adulteração. GCM autentica — um blob mexido
// no banco falha em vez de devolver bytes corrompidos que viram um .pfx
// inválido três camadas adiante, num erro que não diz nada.

const RE_B64 = /^[A-Za-z0-9+/]+=*$/

function chave(): Buffer {
  const hex = process.env.CERT_MASTER_KEY
  if (!hex) throw new Error('CERT_MASTER_KEY não configurada')
  const bytes = Buffer.from(hex, 'hex')
  if (bytes.length !== 32) throw new Error('CERT_MASTER_KEY precisa ter 32 bytes em hex (64 caracteres)')
  return bytes
}

/** `iv:tag:dados`, tudo em base64, numa string só — cabe numa coluna text. */
export function cifrar(conteudo: string | Buffer): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', chave(), iv)
  const dados = Buffer.concat([cipher.update(Buffer.from(conteudo)), cipher.final()])
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), dados.toString('base64')].join(':')
}

export function decifrar(pacote: string): Buffer {
  const [iv, tag, dados] = pacote.split(':')
  if (!iv || !tag || !dados) throw new Error('Pacote cifrado malformado')
  const decipher = createDecipheriv('aes-256-gcm', chave(), Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(dados, 'base64')), decipher.final()])
}

/**
 * Falha cedo se `CERT_MASTER_KEY` falta ou tem tamanho errado. Chame antes de uma chamada de rede que gasta um valor de
 * uso único (code do OAuth, refresh token): se a gravação cifrada falhasse depois, o valor novo se perderia.
 */
export function exigirChaveMestra(): void {
  chave()
}

/**
 * O valor tem a forma de um pacote de `cifrar()`: 3 partes em base64, iv de 12 bytes e tag de 16. O tamanho é o que separa
 * um pacote de um segredo antigo, em texto puro, que por acaso tenha dois ":".
 */
export function pacoteCifrado(valor: string): boolean {
  const partes = valor.split(':')
  if (partes.length !== 3 || !partes.every(p => RE_B64.test(p))) return false
  const [iv, tag] = partes
  return Buffer.from(iv, 'base64').length === 12 && Buffer.from(tag, 'base64').length === 16
}

/**
 * O segredo pronto para uso: abre o pacote e devolve o texto puro como está. Aceita o texto puro porque o valor gravado antes
 * da cifra segue assim até a conversão rodar no banco, e o deploy pode chegar antes dela. Vazio ou ausente vira `null`.
 */
export function lerSegredo(valor: string): string
export function lerSegredo(valor: string | null): string | null
export function lerSegredo(valor: string | null): string | null {
  if (!valor) return null
  return pacoteCifrado(valor) ? decifrar(valor).toString('utf8') : valor
}
