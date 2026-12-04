// Mecânicos que o filtro de OS oferece para um conjunto de lojas. O não-sócio só vê as OS da loja própria,
// então um mecânico de outra loja (mesmo de um grupo marcado) no filtro zeraria a lista.
export function mecanicosDasLojas<M extends { lojaId: string | null }>(mecanicos: M[], lojaIds: string[]): M[] {
  return mecanicos.filter(m => m.lojaId !== null && lojaIds.includes(m.lojaId))
}
