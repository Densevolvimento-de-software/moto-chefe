import { acharCnpjNaLista } from '@/lib/grupo-cnpj'

/**
 * Avisa quando o CNPJ do contrato não é um dos CNPJs do grupo; não impede o vínculo (ADR-0011).
 * A ativação usa o mesmo critério: o CNPJ do contrato, achado na lista.
 */
export function avisoCnpjDoGrupo(cnpjAdesao: string | null, cnpjsDoGrupo: readonly { cnpj: string }[]): string | null {
  if (!cnpjAdesao) return null
  if (acharCnpjNaLista(cnpjsDoGrupo, cnpjAdesao)) return null
  return 'Vinculado, mas o CNPJ do contrato não é um dos CNPJs do grupo. Confira se é o grupo certo: a ativação usa o CNPJ do contrato.'
}

/**
 * Quando a adesão pode definir a mensalidade de um grupo: só com o contrato assinado e
 * nunca recusada. Desligar (grupoId nulo) é sempre permitido.
 */
export function motivoBloqueioVinculo(p: { grupoId: string | null; statusAdesao: string; contratoAssinado: boolean }): string | null {
  if (!p.grupoId) return null
  if (p.statusAdesao === 'recusada') return 'Adesão recusada não define a mensalidade de um grupo'
  if (!p.contratoAssinado) return 'Ligue o grupo depois que o contrato for assinado'
  return null
}
