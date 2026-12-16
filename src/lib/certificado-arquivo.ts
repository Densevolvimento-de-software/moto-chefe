// O que o servidor e o navegador usam do envio do A1, sem banco e sem zod: o painel de Notas fiscais importa daqui.

export const LIMITE_CERT_BYTES = 512 * 1024

export type ArquivoValido = { ok: true; extensao: string } | { ok: false; erro: string }

/** Quando a gravação falha, e também quando a tela não recebeu resposta nenhuma: a pessoa só precisa saber que tentar de novo é seguro. */
export const FRASE_A1_NAO_GUARDADO = 'Não foi possível guardar o certificado. Tente de novo.'

/**
 * Certificado A1 (.pfx/.p12). Além do nome e do tamanho, confere o primeiro byte: um PKCS#12
 * é uma sequência DER e começa em 0x30, então barra arquivo renomeado que não é certificado.
 */
export function validarArquivoCert(nome: string, bytes: Uint8Array): ArquivoValido {
  if (bytes.length === 0) return { ok: false, erro: 'Anexe o certificado digital' }
  if (bytes.length > LIMITE_CERT_BYTES) return { ok: false, erro: 'Certificado maior que 512 KB' }
  if (!/\.(pfx|p12)$/i.test(nome) || bytes[0] !== 0x30) {
    return { ok: false, erro: 'O certificado precisa ser um arquivo A1 (.pfx ou .p12)' }
  }
  return { ok: true, extensao: nome.split('.').pop()!.toLowerCase() }
}
