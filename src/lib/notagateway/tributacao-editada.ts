import { normalizarCest, normalizarNcm } from '@/lib/nfe-fiscal'
import { parseNumeroBR } from '@/lib/numero-br'
import { ehObjeto } from '@/lib/objeto'
import { regimeDoCodigo, type RegimeDoIcms } from './avisos-cadastro'
import { percentual } from './difal'
import type { TributacaoNota } from './tributacao'

/**
 * Os campos da tributação que quem emite pode mudar só naquela nota (#842, #843, ADR-0031), em grupos: a tela mostra um grupo por aba. Os outros
 * (PIS, COFINS, IPI, IBPT) continuam vindo da regra do CNPJ. Puro: a tela confere com a mesma função que o servidor, antes de enviar.
 */
export const CAMPOS_DO_PRODUTO = ['naturezaOperacao', 'cfop', 'ncm', 'cest', 'origem'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_DO_ICMS = ['cstIcms', 'aliquotaIcms'] as const satisfies readonly (keyof TributacaoNota)[]
export const CAMPOS_EDITAVEIS = [...CAMPOS_DO_PRODUTO, ...CAMPOS_DO_ICMS] as const
export type CampoEditavel = (typeof CAMPOS_EDITAVEIS)[number]
/** Só o que mudou. Campo ausente = a nota leva o padrão; `cest: ''` = a nota sai sem CEST; `aliquotaIcms: ''` = sem alíquota. */
export type EdicaoTributacao = Partial<Record<CampoEditavel, string>>

/** O padrão da nota nos campos editáveis, em texto: o que a regra e a ficha dão, sem campo nulo. A tela compara o rascunho com ele. */
export type PadraoEditavel = Record<CampoEditavel, string>

export const ROTULO_DO_CAMPO: Record<CampoEditavel, string> = {
  naturezaOperacao: 'Natureza da operação', cfop: 'CFOP', ncm: 'NCM', cest: 'CEST', origem: 'Origem fiscal',
  cstIcms: 'Código do ICMS', aliquotaIcms: 'Alíquota do ICMS',
}

export type CodigoIcms = { codigo: string; nome: string; pedeAliquota: boolean }

/**
 * Os códigos de ICMS que a nota aceita (Q5 do grilling da #840): os 4 CST e os 5 CSOSN da venda de moto, com o significado da doc da NG
 * (https://docs.notagateway.com.br/v2/docs/cst-icms-e-csosn). Só o CST 00 pede alíquota; os outros não a usam, e a venda com DIFAL leva
 * alíquota em qualquer um (a interestadual é a do ICMS da nota). O regime do código sai do formato dele (`regimeDoCodigo`).
 */
export const CODIGOS_ICMS: readonly CodigoIcms[] = [
  { codigo: '00', nome: 'Tributada integralmente', pedeAliquota: true },
  { codigo: '40', nome: 'Isenta', pedeAliquota: false },
  { codigo: '41', nome: 'Não tributada', pedeAliquota: false },
  { codigo: '60', nome: 'ICMS cobrado anteriormente por substituição tributária', pedeAliquota: false },
  { codigo: '102', nome: 'Tributada pelo Simples Nacional sem permissão de crédito', pedeAliquota: false },
  { codigo: '103', nome: 'Isenção do ICMS no Simples Nacional para faixa de receita bruta', pedeAliquota: false },
  { codigo: '300', nome: 'Imune', pedeAliquota: false },
  { codigo: '400', nome: 'Não tributada pelo Simples Nacional', pedeAliquota: false },
  { codigo: '500', nome: 'ICMS cobrado anteriormente por substituição tributária (substituído) ou por antecipação', pedeAliquota: false },
]

/** O código está na lista da nota: a leitura do pedido e a conferência do ICMS perguntam a mesma coisa. */
export const ehCodigoIcms = (codigo: unknown): boolean => CODIGOS_ICMS.some(c => c.codigo === codigo)

/** Código da lista que pede alíquota. Código fora da lista (o da regra, quando não é um destes) não pede. */
export const codigoIcmsPedeAliquota = (codigo: string): boolean => CODIGOS_ICMS.find(c => c.codigo === codigo)?.pedeAliquota ?? false

/** A lista para a tela: os códigos do regime da empresa na NG primeiro; sem regime conhecido, a ordem da lista. */
export function ordenarCodigosIcms(regime: RegimeDoIcms | null): readonly CodigoIcms[] {
  if (!regime) return CODIGOS_ICMS
  const doRegime = (c: CodigoIcms) => regimeDoCodigo(c.codigo) === regime
  return [...CODIGOS_ICMS.filter(doRegime), ...CODIGOS_ICMS.filter(c => !doRegime(c))]
}

/** Origem da mercadoria (tabela da NF-e): a ficha da moto e a edição da nota usam esta lista. */
export const ORIGENS: readonly (readonly [string, string])[] = [
  ['0', '0 — Nacional'],
  ['1', '1 — Estrangeira, importação direta'],
  ['2', '2 — Estrangeira, adquirida no mercado interno'],
  ['3', '3 — Nacional, conteúdo importado 40–70%'],
  ['4', '4 — Nacional, processo produtivo básico'],
  ['5', '5 — Nacional, conteúdo importado até 40%'],
  ['6', '6 — Estrangeira direta, sem similar'],
  ['7', '7 — Estrangeira interna, sem similar'],
  ['8', '8 — Nacional, conteúdo importado acima de 70%'],
]

export const ehOrigem = (v: unknown): boolean => ORIGENS.some(([valor]) => valor === v)

type Leitura = { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo?: CampoEditavel }
type Campo = { ok: true; valor: string } | { ok: false; erro: string }

// Decimal com ponto, sem milhar nem expoente: a forma em que `lerPercentual` devolve o valor e em que a tela o envia ao servidor.
const DECIMAL_COM_PONTO = /^\d+(\.\d+)?$/

/**
 * Lê um percentual digitado, com vírgula ou ponto: vazio passa como vazio (sem percentual), de 0 a 100 volta em texto com ponto
 * ("12,5" vira "12.5"), o resto recusa. `nome` abre a frase de recusa. A tela e o servidor leem pela mesma função.
 * O servidor lê de novo o que a tela devolveu daqui, então o texto devolvido tem que dar o mesmo valor ao ser relido. O
 * `parseNumeroBR` leria "1.234" como milhar (1234) e recusaria; num percentual de 0 a 100 não cabe milhar, então o ponto sozinho é
 * decimal e este texto não passa por ele. Valor que só se escreve com expoente ("1e-7") também ficaria sem releitura: recusa.
 */
export function lerPercentual(texto: string, nome = 'O percentual'): Campo {
  const t = texto.trim()
  if (!t) return { ok: true, valor: '' }
  const n = DECIMAL_COM_PONTO.test(t) ? Number(t) : parseNumeroBR(t)
  const valor = percentual(n) ? String(n) : null
  return valor !== null && DECIMAL_COM_PONTO.test(valor) ? { ok: true, valor } : { ok: false, erro: `${nome} precisa ser um número de 0 a 100` }
}

const CONFERIR: Record<CampoEditavel, (texto: string) => Campo> = {
  naturezaOperacao: t => (t ? { ok: true, valor: t } : { ok: false, erro: 'Informe a natureza da operação' }),
  cfop: t => {
    const cfop = t.replace(/\D/g, '')
    if (cfop.length !== 4) return { ok: false, erro: 'CFOP precisa ter 4 números' }
    // Natureza de saída: 5 dentro do estado, 6 para outro. Nota de entrada (1 a 3) e exterior (7) não saem daqui.
    if (cfop[0] !== '5' && cfop[0] !== '6') return { ok: false, erro: 'O CFOP de venda começa com 5 ou 6' }
    return { ok: true, valor: cfop }
  },
  ncm: t => { const n = normalizarNcm(t); return n.ok ? { ok: true, valor: n.ncm } : { ok: false, erro: n.error } },
  cest: t => { const c = normalizarCest(t); return c.ok ? { ok: true, valor: c.cest ?? '' } : { ok: false, erro: c.error } },
  origem: t => (ehOrigem(t) ? { ok: true, valor: t } : { ok: false, erro: 'Origem fiscal inválida' }),
  cstIcms: t => (ehCodigoIcms(t) ? { ok: true, valor: t } : { ok: false, erro: 'Código do ICMS inválido: escolha um da lista' }),
  aliquotaIcms: t => lerPercentual(t, ROTULO_DO_CAMPO.aliquotaIcms),
}

/**
 * Como `camposMudados` compara cada campo: o percentual pelo número ("4.00" e "4" são o mesmo valor, e vazio, sem percentual, não é 0),
 * o resto pelo texto. É `Record` para o TypeScript cobrar a classificação de todo campo novo: esquecer um percentual aqui faria
 * "0.6500" contra "0.65" virar mudança.
 */
const TIPO_DO_CAMPO: Record<CampoEditavel, 'texto' | 'percentual'> = {
  naturezaOperacao: 'texto', cfop: 'texto', ncm: 'texto', cest: 'texto', origem: 'texto', cstIcms: 'texto', aliquotaIcms: 'percentual',
}
const ehPercentual = (campo: CampoEditavel) => TIPO_DO_CAMPO[campo] === 'percentual'

/**
 * Lê o que o navegador mandou: só os campos editáveis, por nome, e confere cada um. O resto do objeto nunca chega à nota (#891).
 * Sem edição (nulo ou ausente) devolve `{}`. Um campo inválido recusa o pedido todo.
 */
export function lerEdicao(entrada: unknown): Leitura {
  if (entrada == null) return { ok: true, edicao: {} }
  if (!ehObjeto(entrada)) return { ok: false, erro: 'Tributação da nota inválida' }
  const edicao: EdicaoTributacao = {}
  for (const campo of CAMPOS_EDITAVEIS) {
    if (!Object.hasOwn(entrada, campo) || entrada[campo] === undefined) continue
    const bruto = entrada[campo]
    if (typeof bruto !== 'string') return { ok: false, erro: `${ROTULO_DO_CAMPO[campo]}: valor inválido, preencha com texto`, campo }
    const lido = CONFERIR[campo](bruto.trim())
    if (!lido.ok) return { ok: false, erro: lido.erro, campo }
    edicao[campo] = lido.valor
  }
  return { ok: true, edicao }
}

/** O padrão da nota só com os campos editáveis. Montado pela lista, não campo a campo: campo novo na lista entra sem mexer na prévia. Nulo vira vazio. */
export function padraoEditavel(t: Pick<TributacaoNota, CampoEditavel>): PadraoEditavel {
  return Object.fromEntries(CAMPOS_EDITAVEIS.map(campo => [campo, t[campo] ?? ''])) as PadraoEditavel
}

/** A tributação da nota: o padrão da regra com os campos editados por cima. `edicao` vem de `lerEdicao`. */
export function aplicarEdicao(padrao: TributacaoNota, edicao: EdicaoTributacao): TributacaoNota {
  const nota = { ...padrao }
  for (const campo of CAMPOS_EDITAVEIS) {
    const valor = edicao[campo]
    if (valor !== undefined) nota[campo] = valor
  }
  return nota
}

/**
 * O que a edição muda em relação ao padrão. Campo igual ao padrão não conta (a recusa do vendedor e o cartão "de → para" leem daqui).
 * O padrão nulo vale vazio, e o percentual se compara pelo número ("4.00" é "4"), não pelo texto.
 */
export function camposMudados(
  padrao: Pick<TributacaoNota, CampoEditavel>, edicao: EdicaoTributacao,
): { campo: CampoEditavel; de: string; para: string }[] {
  return CAMPOS_EDITAVEIS.flatMap(campo => {
    const para = edicao[campo]
    const de = padrao[campo] ?? ''
    const igual = de === para || (ehPercentual(campo) && de !== '' && para !== '' && Number(de) === Number(para))
    return para !== undefined && !igual ? [{ campo, de, para }] : []
  })
}

/**
 * Cruza o código e a alíquota do ICMS, o que a leitura campo a campo (`lerEdicao`) não enxerga. Roda na tela e no servidor, com o
 * padrão já em texto (`padraoEditavel`) e `exigeDifal` da venda (`vendaExigeDifal`).
 * Sem edição de código nem de alíquota, a edição volta igual: a nota sai como a regra manda, inclusive CST 00 sem alíquota (só avisa).
 * Com edição: CST 00 e venda com DIFAL pedem alíquota (bloqueia); código que não pede alíquota, sem DIFAL, leva a alíquota vazia na
 * própria edição, para o cartão "de → para" e o log da nota a verem sem regra à parte.
 */
export function conferirIcms(
  padrao: Pick<PadraoEditavel, 'cstIcms' | 'aliquotaIcms'>, edicao: EdicaoTributacao, ctx: { exigeDifal: boolean },
): { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo: 'aliquotaIcms' } {
  if (edicao.cstIcms === undefined && edicao.aliquotaIcms === undefined) return { ok: true, edicao }
  const cst = edicao.cstIcms ?? padrao.cstIcms
  const aliquota = edicao.aliquotaIcms ?? padrao.aliquotaIcms
  const pede = codigoIcmsPedeAliquota(cst)
  if (!aliquota && (pede || ctx.exigeDifal)) {
    const erro = pede ? `Informe a alíquota do ICMS: o CST ${cst} pede.` : 'Informe a alíquota do ICMS: a venda leva DIFAL.'
    return { ok: false, erro, campo: 'aliquotaIcms' }
  }
  if (!pede && !ctx.exigeDifal && ehCodigoIcms(cst)) return { ok: true, edicao: { ...edicao, aliquotaIcms: '' } }
  return { ok: true, edicao }
}

/**
 * CFOP que não combina com o destino da venda: só avisa, não bloqueia. Texto provisório até a #850 conferir o `idDest`.
 * `interestadual` vem da prévia, do mesmo cálculo da nota (`ehInterestadual`).
 */
export function avisosDoCfop(cfop: string, interestadual: boolean): string[] {
  if (cfop.startsWith('5') && interestadual) return ['CFOP 5 é de operação dentro do estado, mas o comprador é de outro estado.']
  if (cfop.startsWith('6') && !interestadual) return ['CFOP 6 é de operação para outro estado, mas o comprador é do mesmo estado.']
  return []
}

// Textos provisórios até a #850 (Q9: avisa, não bloqueia).
const FRASE_CST_NO_SIMPLES = 'A Nota Gateway diz que a empresa é do Simples Nacional, mas o código do ICMS desta nota é CST (2 dígitos), e não CSOSN. A SEFAZ pode recusar a nota. Confira com o contador.'
const FRASE_CSOSN_FORA_DO_SIMPLES = 'A Nota Gateway diz que a empresa não é do Simples Nacional, mas o código do ICMS desta nota é CSOSN (3 dígitos), e não CST. A SEFAZ pode recusar a nota. Confira com o contador.'
const FRASE_ACIMA_DE_4 = 'ICMS acima de 4% em venda para outro estado de mercadoria importada (origem 1, 2, 3 ou 8): a SEFAZ pode recusar a nota (rejeição 663). Não vale no faturamento direto de veículo novo. Confira com o contador.'
const FRASE_CST_00_SEM_ALIQUOTA = 'A regra usa CST 00 sem alíquota: a nota sai sem ICMS destacado, como hoje. Informe a alíquota se o contador pedir.'

/** MOC 7.0, Anexo I, p. 109, regra N16-04: operação interestadual de saída, origem 1, 2, 3 ou 8, CST 00, 10, 20, 70 ou 90, alíquota acima de 4. */
const ORIGENS_COM_TETO_DE_4 = ['1', '2', '3', '8']
const CST_COM_TETO_DE_4 = ['00', '10', '20', '70', '90']

export type ContextoDosAvisos = {
  /** A UF do comprador difere da do emitente (`ehInterestadual`), não o CFOP. */
  interestadual: boolean
  /** O regime da empresa na NG; `null` quando ela não disse: sem aviso de regime. */
  regime: RegimeDoIcms | null
  /** O código ou a alíquota do ICMS foi editado nesta nota. */
  icmsEditado: boolean
}

/**
 * Os avisos da tributação da nota, só da tela, que nenhum bloqueia. `t` é o que a nota vai levar (o padrão com a edição por cima).
 * O servidor não confere regime nem teto de 4%: a nota sai (Q5, Q9, ADR-0011).
 */
export function avisosDaTributacao(t: Pick<TributacaoNota, 'cfop' | 'cstIcms' | 'aliquotaIcms' | 'origem'>, ctx: ContextoDosAvisos): string[] {
  const avisos = avisosDoCfop(t.cfop, ctx.interestadual)
  const regimeDoCst = regimeDoCodigo(t.cstIcms)
  if (ctx.regime && regimeDoCst && regimeDoCst !== ctx.regime) {
    avisos.push(ctx.regime === 'simples' ? FRASE_CST_NO_SIMPLES : FRASE_CSOSN_FORA_DO_SIMPLES)
  }
  const aliquota = t.aliquotaIcms ? Number(t.aliquotaIcms) : null
  if (ctx.interestadual && ORIGENS_COM_TETO_DE_4.includes(t.origem) && CST_COM_TETO_DE_4.includes(t.cstIcms) && aliquota !== null && aliquota > 4) {
    avisos.push(FRASE_ACIMA_DE_4)
  }
  if (!ctx.icmsEditado && t.cstIcms === '00' && !t.aliquotaIcms) avisos.push(FRASE_CST_00_SEM_ALIQUOTA)
  return avisos
}
