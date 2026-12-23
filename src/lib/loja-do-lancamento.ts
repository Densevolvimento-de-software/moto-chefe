// Regra pura da loja em que um lançamento novo grava (#153, #1080). Sem banco nem sessão.

export const FRASE_TELA_DE_OUTRA_LOJA = 'Esta tela foi aberta em outra loja, e nada foi salvo. Recarregue a página para lançar na loja atual.'

/**
 * Sócio e admin escolhem a loja; os demais lançam só na própria. Outra loja no pedido de quem é preso à loja é uma tela aberta antes
 * de a loja da pessoa mudar: recusa em vez de gravar na atual sem avisar. Devolve o motivo, porque cada lançamento tem as suas frases.
 */
export function lojaEfetivaDoLancamento(
  usuario: { papel: string; lojaId: string | null },
  lojaPedida: string | null | undefined,
): { lojaId: string } | { recusa: 'sem_loja' | 'outra_loja' } {
  const ehAdmin = usuario.papel === 'admin_geral' || usuario.papel === 'admin_socio'
  if (ehAdmin) return lojaPedida ? { lojaId: lojaPedida } : { recusa: 'sem_loja' }
  if (!usuario.lojaId) return { recusa: 'sem_loja' }
  if (lojaPedida && lojaPedida !== usuario.lojaId) return { recusa: 'outra_loja' }
  return { lojaId: usuario.lojaId }
}
