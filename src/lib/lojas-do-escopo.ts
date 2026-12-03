import { ADMINS } from '@/lib/navegacao'

/** Só admin vê o grupo inteiro. Papel extra não entra aqui de propósito: sem ele, o escopo falha fechado. */
export function veEGrupoInteiro(papel: string): boolean {
  return ADMINS.some(p => p === papel)
}

/**
 * Lojas que a pessoa enxerga: admin, as do grupo (ou a pedida, se for do grupo); os demais, só a própria loja.
 * Sem loja = lista vazia, nunca a base toda (#328 Garantias; #449 Pendências).
 */
export function escopoDeLojas(usuario: { papel: string; lojaId: string | null }, lojasDoGrupo: readonly string[], lojaPedida?: string): string[] {
  if (!veEGrupoInteiro(usuario.papel)) return usuario.lojaId ? [usuario.lojaId] : []
  return lojaPedida && lojasDoGrupo.includes(lojaPedida) ? [lojaPedida] : [...lojasDoGrupo]
}
