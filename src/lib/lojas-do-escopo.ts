import { ADMINS } from '@/lib/navegacao'

/** Só admin vê o grupo inteiro. Papel extra não entra aqui de propósito: sem ele, o escopo falha fechado. */
export function veOGrupoInteiro(papel: string): boolean {
  return ADMINS.some(p => p === papel)
}

/** Loja pedida (ex.: `?loja=`) se estiver no grupo ativo; senão `null`. Pedido de outra Conta ou lixo cai aqui. */
export function lojaPedidaDoGrupo(lojasDoGrupo: readonly string[], pedida?: string | null): string | null {
  return pedida && lojasDoGrupo.includes(pedida) ? pedida : null
}

/**
 * Lojas que a pessoa enxerga: admin, as do grupo (ou a pedida, se for do grupo); os demais, só a própria loja.
 * Sem loja = lista vazia, nunca a base toda (#328 Garantias; #449 Pendências).
 */
export function escopoDeLojas(usuario: { papel: string; lojaId: string | null }, lojasDoGrupo: readonly string[], lojaPedida?: string): string[] {
  if (!veOGrupoInteiro(usuario.papel)) return usuario.lojaId ? [usuario.lojaId] : []
  const pedida = lojaPedidaDoGrupo(lojasDoGrupo, lojaPedida)
  return pedida ? [pedida] : [...lojasDoGrupo]
}
