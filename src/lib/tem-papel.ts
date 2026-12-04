// Regra de papel da sessão, sem dependências: o helper de teste de página troca '@/lib/auth' inteiro e precisa dela
// sem carregar o auth real.
export function temPapel(usuario: { papel: string; papeisExtras?: string[] | null }, papel: string) {
  return usuario.papel === papel || (usuario.papeisExtras ?? []).includes(papel)
}
