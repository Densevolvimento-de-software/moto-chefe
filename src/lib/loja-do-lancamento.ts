// Regra pura da loja em que um lançamento novo grava (#153). Sem banco nem sessão.

/** Loja do lançamento: o sócio escolhe; os demais lançam só na própria loja. */
export function lojaEfetivaDoLancamento(
  usuario: { papel: string; lojaId: string | null },
  lojaPedida: string | null | undefined,
): { lojaId: string } | { erro: string } {
  const ehAdmin = usuario.papel === 'admin_geral' || usuario.papel === 'admin_socio'
  if (ehAdmin) return lojaPedida ? { lojaId: lojaPedida } : { erro: 'Loja inválida' }
  if (!usuario.lojaId) return { erro: 'Loja inválida' }
  if (lojaPedida && lojaPedida !== usuario.lojaId) return { erro: 'Sem permissão para esta loja' }
  return { lojaId: usuario.lojaId }
}
