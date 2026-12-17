import type { TributacaoNota } from './tributacao'

export const CAMPOS_EDITAVEIS = ['naturezaOperacao', 'cfop', 'ncm', 'cest', 'origem'] as const satisfies readonly (keyof TributacaoNota)[]
export type CampoEditavel = (typeof CAMPOS_EDITAVEIS)[number]
export type EdicaoTributacao = Partial<Record<CampoEditavel, string>>

export const ROTULO_DO_CAMPO: Record<CampoEditavel, string> = {
  naturezaOperacao: 'Natureza da operação', cfop: 'CFOP', ncm: 'NCM', cest: 'CEST', origem: 'Origem fiscal',
}

export const ORIGENS: readonly (readonly [string, string])[] = []

export function lerEdicao(_entrada: unknown): { ok: true; edicao: EdicaoTributacao } | { ok: false; erro: string; campo?: CampoEditavel } {
  return { ok: true, edicao: {} }
}

export function aplicarEdicao(padrao: TributacaoNota, _edicao: EdicaoTributacao): TributacaoNota {
  return padrao
}

export function camposMudados(
  _padrao: Pick<TributacaoNota, CampoEditavel>, _edicao: EdicaoTributacao,
): { campo: CampoEditavel; de: string; para: string }[] {
  return []
}

export function avisosDaTributacao(_t: Pick<TributacaoNota, 'cfop'>, _interestadual: boolean): string[] {
  return []
}
