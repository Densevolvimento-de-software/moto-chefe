// Numeração da NF-e na Nota Gateway (#628, PR11): o que a empresa tem configurado e o que o painel do CNPJ mostra dela.
import { ehObjeto } from '@/lib/objeto'
import { semZerosAEsquerda } from '@/lib/texto'
import type { ConfigNotaGateway } from './client'
import { NUMERO_MAXIMO, ufPermiteInutilizacao } from './inutilizacao'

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
export const FRASE_NOTA_EM_ENVIO = 'Há uma nota em envio neste CNPJ. Espere ela terminar e tente de novo.'
export const FRASE_NG_NAO_ACEITOU = 'A Nota Gateway não aceitou a numeração. Nada foi alterado.'
export const FRASE_NAO_CONFIRMOU = 'Não deu para confirmar a gravação. Reabra o painel e confira os números antes de emitir.'

/** O que a tela e o servidor pedem à gravação antes de o POST sair: recusa (com a numeração que a NG tem agora, se mudou) ou as frases a confirmar. */
export type Barreira = { erro: string; atual?: Numeracao | null } | { confirmar: string[] }

const ausente = (v: unknown) => v === undefined || v === null
// Valor de quem ainda não configurou: o que a NG ou o C# põem de padrão (texto em branco, zero), como o `null` do ambiente inteiro.
const emBranco = (v: unknown) => ausente(v) || v === 0 || (typeof v === 'string' && v.trim() === '')

/** O pedido vem do navegador: o que não é uma numeração (ou o `null` de "não configurada") nunca é igual à da NG. */
export function mesmaNumeracao(pedida: unknown, naNg: Numeracao | null): boolean {
  if (pedida === null || naNg === null) return pedida === naNg
  // A série pedida chega sem zeros à esquerda (validarNumeracaoPedida) e a da NG vem como está gravada: "002" e "2" são a mesma série.
  return ehObjeto(pedida) && typeof pedida.serie === 'string' && semZerosAEsquerda(pedida.serie) === semZerosAEsquerda(naNg.serie)
    && pedida.proximoNumero === naNg.proximoNumero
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

/** Série de emitente CNPJ com aplicativo próprio: 0 a 889 no MOC 7.0 (Visão Geral, tabela 2-4); o MOVA aceita de 1 a 889. */
const SERIE_MAXIMA = 889
export const FRASE_SERIE = `A série vai de 1 a ${SERIE_MAXIMA}.`
export const FRASE_NUMERO = `O número vai de 1 a ${NUMERO_MAXIMO.toLocaleString('pt-BR')}.`

/** Antes da NG: a série sai sem zeros à esquerda ("001" e "1" são a mesma para a SEFAZ) e o número é inteiro dentro do limite de 9 dígitos. */
export function validarNumeracaoPedida(serie: unknown, proximoNumero: unknown): { ok: true; numeracao: Numeracao } | { ok: false; erro: string } {
  const texto = typeof serie === 'string' ? serie.trim() : ''
  if (!/^\d{1,3}$/.test(texto) || Number(texto) < 1 || Number(texto) > SERIE_MAXIMA) return { ok: false, erro: FRASE_SERIE }
  if (typeof proximoNumero !== 'number' || !Number.isInteger(proximoNumero) || proximoNumero < 1 || proximoNumero > NUMERO_MAXIMO) return { ok: false, erro: FRASE_NUMERO }
  return { ok: true, numeracao: { serie: String(Number(texto)), proximoNumero } }
}

export const FRASE_PRIMEIRA_VEZ = 'Se este CNPJ já emitiu NF-e por outro sistema nesta série, use o número seguinte ao da última nota de lá, ou uma série que ele não usa.'

/** Números sem nota do MOVA entre o maior usado e o pedido; a lei dá até o dia 10 do mês seguinte para inutilizá-los (Ajuste SINIEF 07/05, cláusula 14ª). */
export type Pulo = { de: number; ate: number }

function frasePulo({ de, ate }: Pulo, uf: string | null): string {
  const um = de === ate
  const quais = um ? `O número ${de} não tem nota do MOVA.` : `Os números ${de} a ${ate} não têm nota do MOVA.`
  // AC, BA e SP não têm inutilização desde 01/11/2026 (Ajuste SINIEF 40/26, § 6º novo): mandar inutilizar ali seria mandar o que a regra dispensa.
  if (uf !== null && !ufPermiteInutilizacao(uf)) return `${quais} Neste estado não é preciso inutilizar.`
  return `${quais} ${um ? 'Se não foi usado por outro sistema, precisa ser inutilizado' : 'Se não foram usados por outro sistema, precisam ser inutilizados'} até o dia 10 do mês seguinte.`
}

/**
 * N2: a regra da numeração de produção, pura. `maior` é o maior número que o MOVA usou na série (null = nenhuma nota) e `atual` é o que a NG
 * tem agora. Número menor ou igual ao maior é recusado sem opção de confirmar; o resto devolve as frases que a tela confirma (vazias quando
 * não há o que confirmar). Nenhuma frase chama o número do Bling de último usado: o acervo só tem NF-e de saída, até a data da carga.
 * Na homologação não há trava (N04): quem chama nem chega aqui.
 */
export function conferirNumeracaoDeProducao(
  e: { numero: number; serie: string; maior: number | null; atual: Numeracao | null; uf: string | null },
): { erro: string } | { confirmar: string[]; pulo: Pulo | null } {
  if (e.maior !== null && e.numero <= e.maior) return { erro: `O número precisa ser maior que ${e.maior}, o último usado pelo MOVA nesta série.` }
  const confirmar: string[] = []
  let pulo: Pulo | null = null
  if (e.maior === null) confirmar.push(FRASE_PRIMEIRA_VEZ)
  else if (e.numero > e.maior + 1) {
    pulo = { de: e.maior + 1, ate: e.numero - 1 }
    confirmar.push(frasePulo(pulo, e.uf))
  }
  // Voltar para antes do que a NG tem, mas depois do último do MOVA: pode haver nota emitida fora do MOVA nesse trecho, e recusar deixaria um erro de digitação sem volta.
  if (e.atual && semZerosAEsquerda(e.atual.serie) === semZerosAEsquerda(e.serie) && e.numero < e.atual.proximoNumero) {
    confirmar.push(`A Nota Gateway está no número ${e.atual.proximoNumero}. Voltar para ${e.numero} pode repetir um número já usado por outro sistema. Confira antes de gravar.`)
  }
  return { confirmar, pulo }
}

/** Sem frase a confirmar, nada falta. Com frases, a tela reenvia as que o servidor mandou, e só vale se forem as de agora (a faixa pode ter mudado), na ordem que for. */
export function confirmouTudo(confirmado: unknown, frases: string[]): boolean {
  return frases.length === 0 || (Array.isArray(confirmado) && confirmado.length === frases.length && frases.every(f => confirmado.includes(f)))
}
