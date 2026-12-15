// A credencial da NG de um CNPJ está completa? O `empresaId` nunca vai para a tela (#439): ela só sabe se o CNPJ tem empresa, pelo leitor
// de /admin/notas-fiscais. O token vem da variável (#628).

/**
 * Empresa gravada: é o cadastro que configNotaGatewayDoCnpj exige. A variável do token não entra aqui:
 * a falta dela é do servidor e aparece na ação (tokenDaNotaGateway), não como falta de cadastro.
 */
export function credencialCompleta(cfg: { empresaId: string | null }): boolean {
  return !!cfg.empresaId
}
