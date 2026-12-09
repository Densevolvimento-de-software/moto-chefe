// Via assinada em papel (#675). A Vercel recusa corpo de Function acima de 4,5 MB com 413, antes da
// Server Action rodar. O teto do anexo fica abaixo disso, com folga para o envelope do multipart.

export const LIMITE_VIA_MB = 4
export const LIMITE_VIA_BYTES = LIMITE_VIA_MB * 1024 * 1024
export const TIPOS_VIA = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const

export type DecisaoVia =
  | { acao: 'enviar' }
  | { acao: 'comprimir' }
  | { acao: 'recusar'; motivo: string }

export function megabytes(bytes: number): string {
  // Arredonda para cima: 4,01 MB não pode aparecer como "4,0 MB acima do limite de 4 MB".
  const mb = Math.ceil((bytes * 10) / (1024 * 1024)) / 10
  return mb.toFixed(1).replace('.', ',')
}

export function mensagemViaGrande(bytes: number): string {
  return `Arquivo de ${megabytes(bytes)} MB, acima do limite de ${LIMITE_VIA_MB} MB. Tire a foto em resolução menor ou envie as fotos separadas, em arquivos diferentes.`
}

export const MENSAGEM_VIA_NAO_COUBE = `Não deu para reduzir esta foto até ${LIMITE_VIA_MB} MB. Tire a foto em resolução menor ou envie as fotos separadas.`

export const MENSAGEM_TIPO_VIA = 'Envie uma imagem (JPG, PNG, WEBP) ou um PDF'

/** Decide o que fazer com o arquivo antes de qualquer envio: nada sai do navegador numa recusa. */
export function decidirViaPapel(arquivo: { type: string; size: number }): DecisaoVia {
  if (!(TIPOS_VIA as readonly string[]).includes(arquivo.type)) return { acao: 'recusar', motivo: MENSAGEM_TIPO_VIA }
  if (arquivo.size <= LIMITE_VIA_BYTES) return { acao: 'enviar' }
  // PDF não se recomprime aqui: só dá para pedir um arquivo menor.
  if (arquivo.type === 'application/pdf') return { acao: 'recusar', motivo: mensagemViaGrande(arquivo.size) }
  return { acao: 'comprimir' }
}

/** Maior lado e qualidade de cada tentativa de recompressão, do mais legível ao mais leve. */
export const TENTATIVAS_COMPRESSAO = [
  { ladoMax: 2048, qualidade: 0.85 },
  { ladoMax: 2048, qualidade: 0.7 },
  { ladoMax: 1600, qualidade: 0.7 },
  { ladoMax: 1600, qualidade: 0.5 },
  { ladoMax: 1200, qualidade: 0.6 },
] as const

/** Tamanho do desenho ao reduzir para o maior lado dado; nunca aumenta a imagem. */
export function dimensoesReduzidas(largura: number, altura: number, ladoMax: number): { largura: number; altura: number } {
  const maior = Math.max(largura, altura)
  if (maior <= ladoMax) return { largura, altura }
  const fator = ladoMax / maior
  return { largura: Math.round(largura * fator), altura: Math.round(altura * fator) }
}
