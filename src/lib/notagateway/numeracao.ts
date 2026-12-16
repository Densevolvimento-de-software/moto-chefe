// Numeração da NF-e na Nota Gateway (#628, PR11): o que a empresa tem configurado e o que o painel do CNPJ mostra dela.
import type { ConfigNotaGateway } from './client'

type Ambiente = ConfigNotaGateway['ambiente']

/** Série e próximo número a sair, como a NG os guarda (Consultar Empresa: `serieNFe` e `sequencialNFe`). */
export type Numeracao = { serie: string; proximoNumero: number }

/** Última nota do acervo do Bling numa série do CNPJ, com a data dela. */
export type UltimaDoBling = { serie: string; numero: number; data: string | null }

/** O que o painel mostra da numeração de um ambiente. */
export type NumeracaoNoPainel = {
  /** Série e próximo número na NG; null = "não configurada". */
  atual: Numeracao | null
  /** Maior número usado pelo MOVA na série de `atual`; null = nenhuma nota, sem série ou a consulta ao banco falhou. */
  ultimaDoMova: number | null
  /** Só em produção: NF-e de saída guardadas do Bling, a maior por série. Vazio na homologação, sem nota guardada ou se a consulta falhou. */
  ultimasDoBling: UltimaDoBling[]
  /** Só a homologação não configurada; ver `sugestaoDaNumeracao`. */
  sugestao: Numeracao | null
}

export const CHAVE_DO_AMBIENTE = { Producao: 'ambienteProducao', Homologacao: 'ambienteHomologacao' } as const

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

// ─── Gravação (PR11b) ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const FRASE_PRODUCAO_SO_NA_PRODUCAO = 'A numeração de produção só é gravada no MOVA em produção.'
export const FRASE_EMPRESA_COM_PRODUCAO = 'Esta empresa tem numeração de produção. Fora da produção, o MOVA não grava a numeração dela.'

/** O que a tela e o servidor pedem à gravação antes de o POST sair: recusa (com a numeração que a NG tem agora, se mudou) ou as frases a confirmar. */
export type Barreira = { erro: string; atual?: Numeracao | null } | { confirmar: string[] }

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const ausente = (v: unknown) => v === undefined || v === null

/**
 * O bloco `emissaoNFeProduto` da empresa como a gravação o usa. `null` quando o que está lá não dá para mesclar (não é objeto): quem chama
 * recusa, em vez de gravar por cima. `temProducao` vale para qualquer coisa que não seja ausente ou nula, mesmo ilegível: fora da produção,
 * ler "não há nada" onde há algo deixaria a homologação passar sobre uma empresa de verdade.
 */
export function emissaoParaGravar(empresa: Record<string, unknown>, ambiente: Ambiente): { bloco: Record<string, unknown>; temProducao: boolean } | null {
  const bloco = empresa.emissaoNFeProduto ?? {}
  if (!ehObjeto(bloco)) return null
  const doAmbiente = bloco[CHAVE_DO_AMBIENTE[ambiente]]
  if (!ausente(doAmbiente) && !ehObjeto(doAmbiente)) return null
  return { bloco, temProducao: !ausente(bloco[CHAVE_DO_AMBIENTE.Producao]) }
}
