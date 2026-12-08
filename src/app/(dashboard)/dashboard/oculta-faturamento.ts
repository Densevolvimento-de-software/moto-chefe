import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO } from '@/lib/liberacao-gradual-lista'

type Usuario = Parameters<typeof liberadaNaSessao>[0] & { papel: string }

/**
 * Decide no servidor, antes de consultar a série diária e o faturamento de OS: o valor sai da página, não só da tela.
 * Papel primeiro: só o mecânico é afetado, e só no grupo ativo com a Liberação gradual ligada.
 */
export async function ocultaFaturamentoDoMecanico(usuario: Usuario): Promise<boolean> {
  return usuario.papel === 'mecanico' && (await liberadaNaSessao(usuario, CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO))
}
