'use server'
// Salvar a resposta de uma conta do Open Finance do grupo (#634, ADR-0028). Gravação curta e sem mcp.ai: Server Action, e não Route
// Handler como a leitura (que demora). O navegador manda só os dois ids e as 4 respostas; quem responde sai da sessão.
import { exigirAdminGeral } from '@/lib/admin-geral'
import { salvarResposta } from '@/lib/open-finance-respostas'
import { acao, type ResultadoAction } from '@/lib/resultado-action'

export async function salvarRespostaAction(grupoId: string, linhaId: string, resposta: unknown): Promise<ResultadoAction> {
  return acao(async () => {
    const usuario = await exigirAdminGeral()
    await salvarResposta({ grupoId, linhaId, pedido: resposta, usuarioId: usuario.id })
  })
}
