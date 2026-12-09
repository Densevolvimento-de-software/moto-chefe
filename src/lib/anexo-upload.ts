// Anexo que o navegador manda para uma Server Action (#675, #679). A Vercel recusa corpo de Function
// acima de 4,5 MB com 413 antes da action rodar (https://vercel.com/docs/functions/limitations, "Request
// body size"). O teto fica abaixo disso, com folga para o envelope do multipart.

export const LIMITE_ANEXO_MB = 4
export const LIMITE_ANEXO_BYTES = LIMITE_ANEXO_MB * 1024 * 1024

/** O que cada tela diz de seu próprio anexo: tipos aceitos, mensagens de tipo e de arquivo vazio. */
export type RegraAnexo = { tipos: readonly string[]; mensagemTipo: string; mensagemVazio: string }

export type DecisaoAnexo =
  | { acao: 'enviar' }
  | { acao: 'comprimir' }
  | { acao: 'recusar'; motivo: string }

export function megabytes(bytes: number): string {
  // Arredonda para cima: 4,01 MB não pode aparecer como "4,0 MB acima do limite de 4 MB".
  const mb = Math.ceil((bytes * 10) / (1024 * 1024)) / 10
  return mb.toFixed(1).replace('.', ',')
}

export function mensagemAnexoGrande(bytes: number): string {
  return `Arquivo de ${megabytes(bytes)} MB, acima do limite de ${LIMITE_ANEXO_MB} MB. Tire a foto em resolução menor ou envie as fotos separadas, em arquivos diferentes.`
}

export const MENSAGEM_ANEXO_NAO_COUBE = `Não deu para reduzir esta foto até ${LIMITE_ANEXO_MB} MB. Tire a foto em resolução menor ou envie as fotos separadas.`

/** Decide o que fazer com o arquivo antes de qualquer envio: nada sai do navegador numa recusa. */
export function decidirAnexo(arquivo: { type: string; size: number }, regra: RegraAnexo): DecisaoAnexo {
  if (arquivo.size === 0) return { acao: 'recusar', motivo: regra.mensagemVazio }
  if (!regra.tipos.includes(arquivo.type)) return { acao: 'recusar', motivo: regra.mensagemTipo }
  if (arquivo.size <= LIMITE_ANEXO_BYTES) return { acao: 'enviar' }
  // PDF não se recomprime no navegador: só dá para pedir um arquivo menor.
  if (arquivo.type === 'application/pdf') return { acao: 'recusar', motivo: mensagemAnexoGrande(arquivo.size) }
  return { acao: 'comprimir' }
}

/**
 * Recusa no servidor, ou null. O servidor não comprime: imagem acima do limite chega aqui só se o
 * navegador for pulado, e recebe a mesma frase de tamanho.
 */
export function recusaDoAnexoNoServidor(arquivo: { type: string; size: number }, regra: RegraAnexo): string | null {
  if (arquivo.size === 0) return regra.mensagemVazio
  if (!regra.tipos.includes(arquivo.type)) return regra.mensagemTipo
  if (arquivo.size > LIMITE_ANEXO_BYTES) return mensagemAnexoGrande(arquivo.size)
  return null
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
