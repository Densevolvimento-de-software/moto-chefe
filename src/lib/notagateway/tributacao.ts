import { centavos } from '@/lib/centavos'
import { ehInterestadual, type VendaParaDifal } from './difal'
import type { DadosVendaMoto, ImpostosItem, RegraSaida } from './payload'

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
  /** Sem edição, só a venda interestadual destaca ICMS (alíquota e base). Com a edição da nota (#843), a interna também, quando o código pede (CST 00). */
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

/**
 * Origem da mercadoria na NOSSA nota a partir da origem da nota de entrada —
 * regra do contador (29/09/2026): 0 sai 0, 1 sai 2, 4 sai 4.
 *
 * A 1 vira 2 porque "importação direta" é de quem importou: na revenda a moto
 * é estrangeira adquirida no mercado interno. O resto passa igual, inclusive a
 * 2, que já é esse caso.
 */
export function origemDeSaida(origemEntrada: string | null | undefined): string {
  const o = (origemEntrada ?? '').trim() || '0'
  return o === '1' ? '2' : o
}

/** O que a escolha lê da venda: o destino (UF do emitente e do comprador) e a ficha da moto. */
export type VendaParaTributar = VendaParaDifal & { moto: Pick<DadosVendaMoto['moto'], 'ncm' | 'cest' | 'origem'> }

/**
 * A tributação da nota para um destino dado, sem olhar a UF do comprador. A tela da recusa escolhe o destino do comprador
 * em correção (#847); a nota sai sempre por `tributacaoDaNota`, que usa o destino da venda gravada.
 */
export function tributacaoPorDestino(venda: Pick<VendaParaTributar, 'moto'>, regra: RegraSaida, interestadual: boolean): TributacaoNota {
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

export type TributosAproximados = NonNullable<ImpostosItem['percentualAproximadoTributos']>['detalhado']

/**
 * O total aproximado de tributos da nota (Lei da Transparência, IBPT): os percentuais federal e estadual sobre o valor da venda, em
 * reais ao centavo. Só um dos dois vale o outro 0; sem nenhum, a nota sai sem o bloco. A nota e a tela leem daqui.
 */
export function tributosAproximados(valor: number, federal: number | undefined, estadual: number | undefined): TributosAproximados | undefined {
  if (federal === undefined && estadual === undefined) return undefined
  const valorFederal = centavos((valor * (federal ?? 0)) / 100)
  const valorEstadual = centavos((valor * (estadual ?? 0)) / 100)
  return {
    percentualFederal: federal ?? 0,
    valorFederal,
    percentualEstadual: estadual ?? 0,
    valorEstadual,
    percentualMunicipal: 0,
    valorMunicipal: 0,
    valorTotal: centavos(valorFederal + valorEstadual),
  }
}

/**
 * A regra de um CNPJ que não tem regra fiscal: tudo vazio, para a nota partir de um padrão em branco que só a edição preenche (#848).
 * NCM, CEST e origem não vêm daqui, vêm da ficha da moto. O `crt` não é lido na emissão; o 0 não é um regime válido de propósito.
 */
export const REGRA_EM_BRANCO: RegraSaida = {
  naturezaOperacao: '', cfopInterno: '', cstIcmsInterno: '', cfopInterestadual: '', cstIcmsInterestadual: '', aliquotaIcmsInterestadual: null,
  cstPis: '', aliquotaPis: null, cstCofins: '', aliquotaCofins: null, cstIpi: null, cstIbsCbs: null, classTribIbsCbs: null,
  crt: 0, origemFixa: null, ibptFederal: null, ibptEstadual: null,
}

export const tributacaoDaNota = (venda: VendaParaTributar, regra: RegraSaida): TributacaoNota =>
  tributacaoPorDestino(venda, regra, ehInterestadual(venda))
