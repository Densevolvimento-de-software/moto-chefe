import { ADMINS } from '@/lib/navegacao'

/** Só admin vê o grupo inteiro. Papel extra não entra aqui de propósito: sem ele, o escopo falha fechado. */
export function veEGrupoInteiro(papel: string): boolean {
  return ADMINS.some(p => p === papel)
}

/** Lojas que a tela lê: o grupo para admin; a própria loja para os demais; nenhuma sem loja. */
export function lojaIdsDoEscopo(usuario: { papel: string; lojaId: string | null }, lojasDoGrupo: readonly string[]): string[] {
  if (veEGrupoInteiro(usuario.papel)) return [...lojasDoGrupo]
  return usuario.lojaId ? [usuario.lojaId] : []
}
