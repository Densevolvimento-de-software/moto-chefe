import { eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos, regrasFiscaisSaida } from '@/lib/db/schema'
import { podeUsuarioVerGrupo } from '@/lib/grupo'
import { podeConfigurarFiscal } from '@/app/(dashboard)/vendas/papeis-nf-saida'

/**
 * Regra de saída do grupo: o que a NOSSA nota leva e não vem do XML de entrada. A do Sul de Minas
 * nasceu das ~200 notas já aceitas pela SEFAZ; a de um lojista novo começa vazia e quem preenche é o
 * contador dele.
 */

type Executor = Pick<typeof db, 'select' | 'insert'>

export const FRASE_REGRA_ESCOLHER_CNPJ = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da regra fiscal.'
export const FRASE_REGRA_JA_TEM_OUTRO_CNPJ = 'Este grupo já tem a regra fiscal de outro CNPJ. Por enquanto, cada grupo guarda só uma.'

export type RegraPayload = {
  grupoId: string
  /** CNPJ do grupo que a regra serve. Sem ele, o grupo tem de ter um CNPJ só. */
  cnpjGrupoId?: string
  naturezaOperacao: string
  cfopInterno: string
  cstIcmsInterno: string
  cfopInterestadual: string
  cstIcmsInterestadual: string
  aliquotaIcmsInterestadual: string
  cstPis: string
  aliquotaPis: string
  cstCofins: string
  aliquotaCofins: string
  cstIpi: string
  cstIbsCbs: string
  classTribIbsCbs: string
  crt: number
  /** '' = usar a origem real da moto (a da nota de entrada). */
  origemFixa: string
  ibptFederal: string
  ibptEstadual: string
}

const ouNulo = (v: string) => (v.trim() === '' ? null : v.trim())

export async function salvarRegraFiscal(usuario: Parameters<typeof podeUsuarioVerGrupo>[0], data: RegraPayload, exec: Executor = db) {
  if (!podeConfigurarFiscal(usuario.papel)) throw new Error('Acesso restrito a Admin Geral e Sócio')
  const [g] = await exec.select({ id: grupos.id }).from(grupos).where(eq(grupos.id, data.grupoId)).limit(1)
  if (!g || !(await podeUsuarioVerGrupo(usuario, data.grupoId, exec))) throw new Error('Grupo não encontrado')

  const obrigatorios: [string, string][] = [
    ['Natureza da operação', data.naturezaOperacao],
    ['CFOP dentro da UF', data.cfopInterno],
    ['CST do ICMS dentro da UF', data.cstIcmsInterno],
    ['CFOP fora da UF', data.cfopInterestadual],
    ['CST do ICMS fora da UF', data.cstIcmsInterestadual],
    ['CST do PIS', data.cstPis],
    ['CST da COFINS', data.cstCofins],
  ]
  const faltando = obrigatorios.filter(([, v]) => !v.trim()).map(([n]) => n)
  if (faltando.length) throw new Error(`Preencha: ${faltando.join(', ')}`)

  const valores = {
    naturezaOperacao: data.naturezaOperacao.trim(),
    cfopInterno: data.cfopInterno.trim(),
    cstIcmsInterno: data.cstIcmsInterno.trim(),
    cfopInterestadual: data.cfopInterestadual.trim(),
    cstIcmsInterestadual: data.cstIcmsInterestadual.trim(),
    aliquotaIcmsInterestadual: ouNulo(data.aliquotaIcmsInterestadual),
    cstPis: data.cstPis.trim(),
    aliquotaPis: ouNulo(data.aliquotaPis),
    cstCofins: data.cstCofins.trim(),
    aliquotaCofins: ouNulo(data.aliquotaCofins),
    cstIpi: ouNulo(data.cstIpi),
    cstIbsCbs: ouNulo(data.cstIbsCbs),
    classTribIbsCbs: ouNulo(data.classTribIbsCbs),
    crt: data.crt,
    origemFixa: ouNulo(data.origemFixa),
    ibptFederal: ouNulo(data.ibptFederal),
    ibptEstadual: ouNulo(data.ibptEstadual),
    atualizadoEm: sql`NOW()` as unknown as Date,
  }

  await exec
    .insert(regrasFiscaisSaida)
    .values({ grupoId: data.grupoId, ...valores })
    .onConflictDoUpdate({ target: regrasFiscaisSaida.grupoId, set: valores })
}
