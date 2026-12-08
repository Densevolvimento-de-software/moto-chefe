// Regras puras dos comprovantes do sinal de uma demanda. Sem banco, Storage nem sessão.
import { extensaoDoComprovante, recusaDoComprovante } from './comprovante-caixa'

export const MAX_COMPROVANTES_SINAL = 5
export const PASTA_COMPROVANTES_SINAL = 'demandas/'
/** Soma máxima dos arquivos: o corpo do pedido na Vercel para em ~4,5MB, e o resto do formulário vai junto. */
export const LIMITE_TOTAL_COMPROVANTES_SINAL = 4 * 1024 * 1024

/** Recusa do conjunto de comprovantes (quantidade, depois cada arquivo, depois a soma), ou null se servem. */
export function recusaDosComprovantesSinal(arquivos: { type: string; size: number }[]): string | null {
  if (arquivos.length === 0) return 'Anexe o comprovante do pagamento do sinal'
  if (arquivos.length > MAX_COMPROVANTES_SINAL) return `Máximo de ${MAX_COMPROVANTES_SINAL} comprovantes`
  for (const arquivo of arquivos) {
    const recusa = recusaDoComprovante(arquivo)
    if (recusa) return recusa
  }
  const total = arquivos.reduce((soma, a) => soma + a.size, 0)
  if (total > LIMITE_TOTAL_COMPROVANTES_SINAL) return 'Os comprovantes somam mais de 4MB. Envie menos arquivos ou fotos menores.'
  return null
}

/** Caminho no bucket, montado no servidor a partir do grupo da loja da demanda. */
export function caminhoDoComprovanteSinal(grupoId: string, tipoArquivo: string, sufixo: string): string {
  return `${PASTA_COMPROVANTES_SINAL}${grupoId}/${sufixo}.${extensaoDoComprovante(tipoArquivo)}`
}

/** Arquivos do campo `file` do FormData (ignora texto e outros campos). */
export function arquivosDoFormData(fd: FormData | undefined): File[] {
  if (!fd) return []
  return fd.getAll('file').filter((v): v is File => v instanceof File)
}
