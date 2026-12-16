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
export const FRASE_OUTRA_EMPRESA = 'A empresa na Nota Gateway não é deste CNPJ. Confira a credencial.'
export const FRASE_NUMERACAO_MUDOU = 'A numeração mudou na Nota Gateway desde que você abriu o painel. Confira os números e grave de novo.'

/** O que a tela e o servidor pedem à gravação antes de o POST sair: recusa (com a numeração que a NG tem agora, se mudou) ou as frases a confirmar. */
export type Barreira = { erro: string; atual?: Numeracao | null } | { confirmar: string[] }

const ehObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const ausente = (v: unknown) => v === undefined || v === null
// Valor de quem ainda não configurou: o que a NG ou o C# põem de padrão (texto em branco, zero), como o `null` do ambiente inteiro.
const emBranco = (v: unknown) => ausente(v) || v === 0 || (typeof v === 'string' && v.trim() === '')

/** O pedido vem do navegador: o que não é uma numeração (ou o `null` de "não configurada") nunca é igual à da NG. */
export function mesmaNumeracao(pedida: unknown, naNg: Numeracao | null): boolean {
  if (pedida === null || naNg === null) return pedida === naNg
  return ehObjeto(pedida) && pedida.serie === naNg.serie && pedida.proximoNumero === naNg.proximoNumero
}

/**
 * O que a gravação lê do cadastro da empresa: o bloco `emissaoNFeProduto` para mesclar, a numeração atual do ambiente e se há numeração de
 * produção. `null` quando o que está lá não dá para mesclar com segurança, e quem chama recusa em vez de gravar por cima: bloco ou ambiente
 * que não é objeto, ou numeração que tem valor mas o MOVA não lê (série vazia com número, número em texto): ler "não há nada" ali
 * deixaria a gravação passar por cima de um valor que o painel nem mostrou. `temProducao` vale para qualquer coisa que não seja ausente
 * ou nula, ilegível ou não, pelo mesmo motivo: fora da produção, ele decide se a homologação pode gravar.
 */
export function emissaoParaGravar(
  empresa: Record<string, unknown>, ambiente: Ambiente,
): { bloco: Record<string, unknown>; atual: Numeracao | null; temProducao: boolean } | null {
  const bloco = empresa.emissaoNFeProduto ?? {}
  if (!ehObjeto(bloco)) return null
  const doAmbiente = bloco[CHAVE_DO_AMBIENTE[ambiente]]
  if (!ausente(doAmbiente) && !ehObjeto(doAmbiente)) return null
  const atual = numeracaoDaEmpresa(empresa)[ambiente]
  if (atual === null && ehObjeto(doAmbiente) && !(emBranco(doAmbiente.serieNFe) && emBranco(doAmbiente.sequencialNFe))) return null
  return { bloco, atual, temProducao: !ausente(bloco[CHAVE_DO_AMBIENTE.Producao]) }
}
