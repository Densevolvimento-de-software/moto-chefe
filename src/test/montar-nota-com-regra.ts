import { montarNfeVendaMoto, type DadosVendaMoto, type RegraSaida } from '@/lib/notagateway/payload'
import { tributacaoDaNota } from '@/lib/notagateway/tributacao'

/** A mesma composição das actions de emissão: resolve a tributação da venda pela regra e monta a nota. */
export const montarNotaComRegra = (venda: DadosVendaMoto, regra: RegraSaida) => montarNfeVendaMoto(venda, tributacaoDaNota(venda, regra))
