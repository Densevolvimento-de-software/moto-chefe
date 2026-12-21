import { normalizarCest, normalizarNcm } from '@/lib/nfe-fiscal'
import { ehObjeto } from '@/lib/objeto'
import type { TributacaoNota } from './tributacao'

/**
 * Os campos da tributação que quem emite pode mudar só naquela nota (#842, ADR-0031). Os outros (CST, alíquotas, IBPT)
 * continuam vindo da regra do CNPJ. Puro: a tela confere com a mesma função que o servidor, antes de enviar.
 */
export const CAMPOS_EDITAVEIS = ['naturezaOperacao', 'cfop', 'ncm', 'cest', 'origem'] as const satisfies readonly (keyof TributacaoNota)[]
export type CampoEditavel = (typeof CAMPOS_EDITAVEIS)[number]
/** Só o que mudou. Campo ausente = a nota leva o padrão; `cest: ''` = a nota sai sem CEST. */
export type EdicaoTributacao = Partial<Record<CampoEditavel, string>>

/** O padrão da nota nos campos editáveis, em texto: o que a regra e a ficha dão, sem campo nulo. A tela compara o rascunho com ele. */
export type PadraoEditavel = Record<CampoEditavel, string>

export const ROTULO_DO_CAMPO: Record<CampoEditavel, string> = {
  naturezaOperacao: 'Natureza da operação', cfop: 'CFOP', ncm: 'NCM', cest: 'CEST', origem: 'Origem fiscal',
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
}

/**
 * Lê o que o navegador mandou: só os 5 campos, por nome, e confere cada um. O resto do objeto nunca chega à nota (#891).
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

/** O que a edição muda em relação ao padrão. Campo igual ao padrão não conta (a recusa do vendedor e o cartão "de → para" leem daqui). */
export function camposMudados(
  padrao: Pick<TributacaoNota, CampoEditavel>, edicao: EdicaoTributacao,
): { campo: CampoEditavel; de: string; para: string }[] {
  return CAMPOS_EDITAVEIS.flatMap(campo => {
    const para = edicao[campo]
    return para !== undefined && para !== padrao[campo] ? [{ campo, de: padrao[campo], para }] : []
  })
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
