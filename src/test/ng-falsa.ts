import type { CadastroDaEmpresaNg } from '@/lib/notagateway/client'

// Sem situação escrita, a empresa está habilitada, com dados completos, sem regime e sem numeração configurada: nenhum aviso.
const SITUACAO_PADRAO: Omit<CadastroDaEmpresaNg, 'cnpj'> = {
  status: 'Habilitada',
  dadosObrigatoriosPreenchidos: true,
  optanteSimplesNacional: null,
  numeracao: { Producao: null, Homologacao: null },
}

/**
 * Dublê da Consultar Empresa da NG: anota as chamadas e devolve o cadastro de cada empresa. Valor só com o
 * CNPJ usa a situação padrão; com a situação, ela vale como escrita.
 */
export function ngFalsa(
  cadastros: Record<string, string | ({ cnpj: string } & Partial<Omit<CadastroDaEmpresaNg, 'cnpj'>>)>,
  opcoes: { foraDoAr?: boolean; cnpjPorToken?: Record<string, string> } = {},
) {
  const chamadas: string[] = []
  return {
    chamadas,
    deps: {
      cadastroDaEmpresaNaNg: async (cfg: { token: string; empresaId: string }): Promise<CadastroDaEmpresaNg> => {
        chamadas.push(cfg.empresaId)
        if (opcoes.foraDoAr) throw new Error('fetch failed')
        const entrada = cadastros[cfg.empresaId]
        const escrito = typeof entrada === 'string' ? { cnpj: entrada } : entrada
        // Token de outra conta da NG enxerga outra empresa com o mesmo id.
        const cnpj = opcoes.cnpjPorToken?.[cfg.token] ?? escrito?.cnpj
        if (!cnpj) throw new Error('HTTP 400')
        return { ...SITUACAO_PADRAO, ...escrito, cnpj }
      },
    },
  }
}
