// Preparo da via assinada no navegador, antes do envio (#675). Só roda no cliente (canvas).
import { LIMITE_VIA_BYTES, MENSAGEM_VIA_NAO_COUBE, TENTATIVAS_COMPRESSAO, decidirViaPapel, dimensoesReduzidas } from './via-papel'

export type ViaPreparada = { ok: true; arquivo: File } | { ok: false; erro: string }

/** Imagem grande vira JPEG menor; PDF ou foto que não couber numa recompressão volta como erro, sem envio. */
export async function prepararViaPapel(original: File): Promise<ViaPreparada> {
  const decisao = decidirViaPapel(original)
  if (decisao.acao === 'recusar') return { ok: false, erro: decisao.motivo }
  if (decisao.acao === 'enviar') return { ok: true, arquivo: original }

  const comprimido = await comprimirFoto(original)
  if (!comprimido) return { ok: false, erro: MENSAGEM_VIA_NAO_COUBE }
  return { ok: true, arquivo: comprimido }
}

async function comprimirFoto(original: File): Promise<File | null> {
  let foto: ImageBitmap
  try {
    foto = await createImageBitmap(original, { imageOrientation: 'from-image' })
  } catch {
    return null
  }
  try {
    for (const { ladoMax, qualidade } of TENTATIVAS_COMPRESSAO) {
      const { largura, altura } = dimensoesReduzidas(foto.width, foto.height, ladoMax)
      const canvas = document.createElement('canvas')
      canvas.width = largura
      canvas.height = altura
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      // Fundo branco: PNG com transparência vira preto ao virar JPEG.
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, largura, altura)
      ctx.drawImage(foto, 0, 0, largura, altura)
      const blob = await new Promise<Blob | null>(resolver => canvas.toBlob(resolver, 'image/jpeg', qualidade))
      if (blob && blob.size <= LIMITE_VIA_BYTES) {
        return new File([blob], nomeJpeg(original.name), { type: 'image/jpeg' })
      }
    }
    return null
  } finally {
    foto.close()
  }
}

function nomeJpeg(nome: string): string {
  return `${nome.replace(/\.[^.]+$/, '')}.jpg`
}
