/** Dublê da Consultar Empresa da NG: anota as chamadas e devolve o CNPJ cadastrado de cada empresa. */
export function ngFalsa(cnpjs: Record<string, string>, opcoes: { foraDoAr?: boolean; cnpjPorToken?: Record<string, string> } = {}) {
  const chamadas: string[] = []
  return {
    chamadas,
    deps: {
      cnpjDaEmpresaNaNg: async (cfg: { token: string; empresaId: string }) => {
        chamadas.push(cfg.empresaId)
        if (opcoes.foraDoAr) throw new Error('fetch failed')
        // Token de outra conta da NG enxerga outra empresa com o mesmo id.
        const cnpj = opcoes.cnpjPorToken?.[cfg.token] ?? cnpjs[cfg.empresaId]
        if (!cnpj) throw new Error('HTTP 400')
        return cnpj
      },
    },
  }
}
