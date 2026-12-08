// Compressão de foto no navegador antes do envio (comprovantes do sinal da demanda): foto de celular passa
// fácil de 4MB, e o corpo do pedido na Vercel para em ~4,5MB. Sem dependência; roda só onde há canvas.
// PDF e o que não for JPG/PNG/WebP passam intactos. Qualquer falha devolve o arquivo original.

export const LADO_MAXIMO_IMAGEM = 1600
export const QUALIDADE_JPEG = 0.8
const TIPOS_COMPRIMIVEIS = ['image/jpeg', 'image/png', 'image/webp']

/** Largura e altura com o lado maior até `ladoMaximo`, mantendo a proporção. Nunca aumenta. */
export function dimensoesReduzidas(largura: number, altura: number, ladoMaximo = LADO_MAXIMO_IMAGEM): { largura: number; altura: number } {
  const maior = Math.max(largura, altura)
  if (!(largura > 0 && altura > 0) || maior <= ladoMaximo) return { largura, altura }
  const escala = ladoMaximo / maior
  return { largura: Math.max(1, Math.round(largura * escala)), altura: Math.max(1, Math.round(altura * escala)) }
}

/** Mesmo nome do original, com a extensão trocada por `.jpg`. */
export function nomeJpg(nome: string): string {
  const semExtensao = nome.replace(/\.[^./\\]*$/, '')
  return `${semExtensao || 'comprovante'}.jpg`
}

/**
 * Foto reduzida (lado maior ≤ 1600px) e regravada em JPEG 0,8. Devolve o original se não for foto, se o
 * navegador não tiver canvas, se algo falhar ou se o resultado não ficar menor.
 */
export async function comprimirImagem(arquivo: File): Promise<File> {
  if (!TIPOS_COMPRIMIVEIS.includes(arquivo.type)) return arquivo
  try {
    const comprimido = await desenharEmJpeg(arquivo)
    return comprimido && comprimido.size < arquivo.size ? comprimido : arquivo
  } catch {
    return arquivo
  }
}

async function desenharEmJpeg(arquivo: File): Promise<File | null> {
  if (typeof globalThis.createImageBitmap !== 'function' || typeof document === 'undefined') return null
  const bitmap = await globalThis.createImageBitmap(arquivo)
  try {
    const { largura, altura } = dimensoesReduzidas(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = largura
    canvas.height = altura
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // Fundo do papel do JPEG (que não tem transparência): sem ele, o PNG transparente sairia com fundo preto.
    // Não é cor de interface; não passa pelas variáveis do globals.css.
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, largura, altura)
    ctx.drawImage(bitmap, 0, 0, largura, altura)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALIDADE_JPEG))
    if (!blob) return null
    return new File([blob], nomeJpg(arquivo.name), { type: 'image/jpeg', lastModified: arquivo.lastModified })
  } finally {
    bitmap.close()
  }
}
