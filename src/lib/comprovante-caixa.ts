// Regras puras do comprovante de um lançamento de caixa (#153). Sem banco, Storage nem sessão.
import { recusaDoAnexoNoServidor, type RegraAnexo } from './anexo-upload'

const EXTENSAO: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
}

export const REGRA_COMPROVANTE: RegraAnexo = {
  tipos: Object.keys(EXTENSAO),
  mensagemTipo: 'Formato não suportado. Envie JPG, PNG, WebP ou PDF.',
  mensagemVazio: 'Arquivo não enviado',
}

/** Recusa do arquivo, ou null se ele serve de comprovante. */
export function recusaDoComprovante(arquivo: { type: string; size: number }): string | null {
  return recusaDoAnexoNoServidor(arquivo, REGRA_COMPROVANTE)
}

/**
 * Caminho no bucket, montado no servidor a partir do grupo da loja do lançamento (regra de Storage do
 * AGENTS.md). Os antigos (`caixa/<arquivo>`) seguem abrindo pelo caminho gravado na linha.
 */
export function caminhoDoComprovanteCaixa(grupoId: string, tipoArquivo: string, sufixo: string): string {
  return `caixa/${grupoId}/${sufixo}.${EXTENSAO[tipoArquivo] ?? 'bin'}`
}
