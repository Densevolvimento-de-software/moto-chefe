// O nome é da época em que a tela recebia a credencial (#439); hoje só sobrou a conferência de credencial completa.

/**
 * Empresa gravada: é o cadastro que configNotaGatewayDoCnpj exige. A variável do token não entra aqui:
 * a falta dela é do servidor e aparece na ação (tokenDaNotaGateway), não como falta de cadastro.
 */
export function credencialCompleta(cfg: { empresaId: string | null }): boolean {
  return !!cfg.empresaId
}
