// Via assinada em papel (#675): tipos aceitos e mensagens próprias da tela. Limite e compressão
// ficam em anexo-upload.ts.
import type { RegraAnexo } from './anexo-upload'

export const TIPOS_VIA = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const

export const MENSAGEM_TIPO_VIA = 'Envie uma imagem (JPG, PNG, WEBP) ou um PDF'

export const REGRA_VIA: RegraAnexo = {
  tipos: TIPOS_VIA,
  mensagemTipo: MENSAGEM_TIPO_VIA,
  mensagemVazio: 'Anexe a foto ou o PDF do documento assinado',
}
