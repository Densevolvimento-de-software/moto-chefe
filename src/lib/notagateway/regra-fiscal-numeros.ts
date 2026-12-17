import { parseNumeroBR } from '../numero-br'

// inteiros + casas = precisão da coluna em src/lib/db/schema.ts (numeric(5,2) e numeric(6,4)).
export const CAMPOS_NUMERICOS_REGRA = {
  aliquotaIcmsInterestadual: { rotulo: 'Alíquota ICMS (%)', exemplo: '12,00', inteiros: 3, casas: 2 },
  aliquotaPis: { rotulo: 'Alíquota PIS (%)', exemplo: '0,65', inteiros: 2, casas: 4 },
  aliquotaCofins: { rotulo: 'Alíquota COFINS (%)', exemplo: '3,00', inteiros: 2, casas: 4 },
  ibptFederal: { rotulo: 'Tributos aprox. federal (%)', exemplo: '5,93', inteiros: 3, casas: 2 },
  ibptEstadual: { rotulo: 'Tributos aprox. estadual (%)', exemplo: '12,00', inteiros: 3, casas: 2 },
} as const

export type CampoNumericoRegra = keyof typeof CAMPOS_NUMERICOS_REGRA

// parseNumeroBR aceita lixo como "5,9,3" (lê 5); esta guarda recusa antes de chegar nele.
const FORMATO_DECIMAL = /^(\d+|\d*[.,]\d+)$/

export type ValoresNumericos = Record<CampoNumericoRegra, string | null>

/** Converte os 5 campos numéricos para o texto que a coluna numeric aceita. Nunca lança por entrada do usuário. */
export function converterCamposNumericos(
  dados: Record<CampoNumericoRegra, string>,
): { ok: true; valores: ValoresNumericos } | { ok: false; erro: string } {
  const valores = {} as ValoresNumericos
  for (const campo of Object.keys(CAMPOS_NUMERICOS_REGRA) as CampoNumericoRegra[]) {
    const { rotulo, exemplo, inteiros, casas } = CAMPOS_NUMERICOS_REGRA[campo]
    const texto = dados[campo].trim()
    if (texto === '') {
      valores[campo] = null
      continue
    }
    const n = FORMATO_DECIMAL.test(texto) ? parseNumeroBR(texto) : null
    if (n === null || !Number.isFinite(n)) return { ok: false, erro: `${rotulo}: use um número, ex.: ${exemplo}` }
    if (Math.abs(n) >= 10 ** inteiros || Number(n.toFixed(casas)) !== n) {
      return { ok: false, erro: `${rotulo}: use até ${casas} casas decimais e menos de ${10 ** inteiros}, ex.: ${exemplo}` }
    }
    valores[campo] = n.toFixed(casas)
  }
  return { ok: true, valores }
}
