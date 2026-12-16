// Numeração da NF-e na Nota Gateway (#628, PR11): o que a empresa tem configurado e o que o painel do CNPJ mostra dela.
import type { ConfigNotaGateway } from './client'

type Ambiente = ConfigNotaGateway['ambiente']

/** Série e próximo número a sair, como a NG os guarda (Consultar Empresa: `serieNFe` e `sequencialNFe`). */
export type Numeracao = { serie: string; proximoNumero: number }

const CHAVE_DO_AMBIENTE = { Producao: 'ambienteProducao', Homologacao: 'ambienteHomologacao' } as const

/**
 * A numeração dos dois ambientes na resposta de Consultar Empresa. A doc não diz se os campos podem faltar: ambiente ausente, nulo,
 * série vazia ou número que não é inteiro positivo contam como "não configurada" (null), nunca como um número inventado.
 */
export function numeracaoDaEmpresa(empresa: unknown): Record<Ambiente, Numeracao | null> {
  const emissao = (empresa as { emissaoNFeProduto?: Record<string, { serieNFe?: unknown; sequencialNFe?: unknown } | null | undefined> } | null)?.emissaoNFeProduto
  const doAmbiente = (ambiente: Ambiente): Numeracao | null => {
    const { serieNFe, sequencialNFe } = emissao?.[CHAVE_DO_AMBIENTE[ambiente]] ?? {}
    const serie = typeof serieNFe === 'string' ? serieNFe.trim() : ''
    return serie && typeof sequencialNFe === 'number' && Number.isInteger(sequencialNFe) && sequencialNFe > 0
      ? { serie, proximoNumero: sequencialNFe }
      : null
  }
  return { Producao: doAmbiente('Producao'), Homologacao: doAmbiente('Homologacao') }
}

/** N06 (#628): só a homologação que ainda não tem numeração ganha sugestão; a de produção vem da última nota emitida, nunca de um palpite. */
export function sugestaoDaNumeracao(ambiente: Ambiente, atual: Numeracao | null): Numeracao | null {
  return ambiente === 'Homologacao' && atual === null ? { serie: '2', proximoNumero: 1 } : null
}
