// O que a tela de /admin/notas-fiscais recebe da credencial da NG (#439). Vai no
// HTML/RSC da página: empresaId nunca entra, só se está cadastrado. O token vem da variável (#628).

import { ambienteDaNg } from './ambiente'

/**
 * Empresa gravada: é o cadastro que configNotaGatewayDoCnpj exige. A variável do token não entra aqui:
 * a falta dela é do servidor e aparece na ação (tokenDaNotaGateway), não como falta de cadastro.
 */
export function credencialCompleta(cfg: { empresaId: string | null }): boolean {
  return !!cfg.empresaId
}

export type CredencialTela = {
  temEmpresa: boolean
  ambiente: 'Homologacao' | 'Producao'
  certificadoEnviadoEm: string | null
}

export function credencialParaTela(cfg: {
  empresaId: string | null
  ambiente: string
  certificadoEnviadoEm: Date | null
}): CredencialTela {
  return {
    temEmpresa: !!cfg.empresaId,
    ambiente: ambienteDaNg(cfg.ambiente),
    certificadoEnviadoEm: cfg.certificadoEnviadoEm?.toISOString() ?? null,
  }
}
