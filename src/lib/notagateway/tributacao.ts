import { ehInterestadual, type VendaParaDifal } from './difal'
import { origemDeSaida, type DadosVendaMoto, type RegraSaida } from './payload'

/**
 * A tributação que a nota leva, já resolvida para o destino da venda (#841).
 *
 * A UF do cliente decide entre a operação interna e a interestadual, e não é só o CFOP que muda: em MG a
 * venda interna sai CST 60 (ST já recolhida pela fábrica) e a interestadual sai CST 00 com ICMS destacado a 12%.
 * Esse valor nasce aqui, uma vez, e a montagem do payload (`montarNfeVendaMoto`) só o escreve no formato da
 * Nota Gateway: quem precisar mudar um campo da nota ou ler a alíquota que ela leva parte deste objeto.
 */
export type TributacaoNota = {
  naturezaOperacao: string
  cfop: string
  ncm: string
  /** Vazio = a nota sai sem CEST (a SEFAZ recusa CEST em branco). */
  cest: string
  origem: string
  cstIcms: string
  /** Só a venda interestadual destaca ICMS (alíquota e base). */
  aliquotaIcms: string | null
  cstPis: string
  aliquotaPis: string | null
  cstCofins: string
  aliquotaCofins: string | null
  /** Sem CST, a nota sai sem o bloco do IPI. */
  cstIpi: string | null
  aliquotaIpi: string
  cstIbsCbs: string | null
  classTribIbsCbs: string | null
  ibptFederal: string | null
  ibptEstadual: string | null
}

/** O que a escolha lê da venda: o destino (UF do emitente e do comprador) e a ficha da moto. */
type VendaParaTributar = VendaParaDifal & { moto: Pick<DadosVendaMoto['moto'], 'ncm' | 'cest' | 'origem'> }

export function tributacaoDaNota(venda: VendaParaTributar, regra: RegraSaida): TributacaoNota {
  const interestadual = ehInterestadual(venda)
  return {
    naturezaOperacao: regra.naturezaOperacao,
    cfop: interestadual ? regra.cfopInterestadual : regra.cfopInterno,
    ncm: venda.moto.ncm,
    cest: venda.moto.cest,
    // `??` e não `||`: a origem fixa '0' é um valor, não "sem origem fixa".
    origem: regra.origemFixa ?? origemDeSaida(venda.moto.origem),
    cstIcms: interestadual ? regra.cstIcmsInterestadual : regra.cstIcmsInterno,
    aliquotaIcms: interestadual ? regra.aliquotaIcmsInterestadual : null,
    cstPis: regra.cstPis,
    aliquotaPis: regra.aliquotaPis,
    cstCofins: regra.cstCofins,
    aliquotaCofins: regra.aliquotaCofins,
    cstIpi: regra.cstIpi,
    // O Bling manda o IPI CST 99 zerado.
    aliquotaIpi: '0',
    cstIbsCbs: regra.cstIbsCbs,
    classTribIbsCbs: regra.classTribIbsCbs,
    ibptFederal: regra.ibptFederal ?? null,
    ibptEstadual: regra.ibptEstadual ?? null,
  }
}
