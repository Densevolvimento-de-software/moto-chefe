// Regras puras dos comprovantes do sinal de uma demanda. Sem banco, Storage nem sessão.
import { extensaoDoComprovante, recusaDoComprovante } from './comprovante-caixa'

export const MAX_COMPROVANTES_SINAL = 5
export const PASTA_COMPROVANTES_SINAL = 'demandas/'

/** Recusa do conjunto de comprovantes (quantidade primeiro, depois cada arquivo), ou null se servem. */
export function recusaDosComprovantesSinal(arquivos: { type: string; size: number }[]): string | null {
  if (arquivos.length === 0) return 'Anexe o comprovante do pagamento do sinal'
  if (arquivos.length > MAX_COMPROVANTES_SINAL) return `Máximo de ${MAX_COMPROVANTES_SINAL} comprovantes`
  for (const arquivo of arquivos) {
    const recusa = recusaDoComprovante(arquivo)
    if (recusa) return recusa
  }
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
