import { calcStatusMultiPagamento, type StatusConc } from './conciliacao-status'

// Quem imprime o relatório de vendas (#505). Admin de rede chega aqui como admin_socio
// (usuarioDaRede), então não aparece na lista.
const PAPEIS_QUE_IMPRIMEM = ['admin_geral', 'admin_socio', 'aux_adm']

export function podeImprimirRelatorioVendas(papel: string): boolean {
  return PAPEIS_QUE_IMPRIMEM.includes(papel)
}

// Mesma regra da lista: a loja da URL só vale se estiver entre as que a pessoa pode ver;
// senão, cai nas permitidas. A URL nunca abre loja de outra Conta.
export function lojasDoFiltro(loja: string | undefined, permitidas: string[]): string[] {
  const pedidas = listaDoParametro(loja)
  return pedidas.length && pedidas.every(id => permitidas.includes(id)) ? pedidas : permitidas
}

export function listaDoParametro(valor?: string): string[] {
  return (valor ?? '').split(',').filter(Boolean)
}

// Cópia da regra de status que a tabela da lista usa para o filtro `conc`. A tabela
// passa a importar daqui, para o relatório filtrar do mesmo jeito.
type VendaParaStatus = {
  pagamentos: unknown
  conciliadoValor: number | string | null
  pixConciliadoValor: number | string | null
  valor: string
  statusConciliacao: string
}

export function statusDaVenda(v: VendaParaStatus): StatusConc {
  const pgtos = (v.pagamentos ?? []) as { tipo: string; valor: number }[]
  const totalLancado = pgtos.reduce((a, p) => a + (Number(p.valor) || 0), 0)

  if (totalLancado < 0.01) {
    if (v.statusConciliacao === 'pendente') return 'pendente'
    if (v.statusConciliacao === 'parcial') return 'parcial'
    if (v.statusConciliacao === 'aprovado') return 'conciliada'
    return 'na'
  }

  return calcStatusMultiPagamento(v.pagamentos, v.conciliadoValor as number, v.pixConciliadoValor as number, v.valor)
}

export function filtrarPorConciliacao<T extends VendaParaStatus>(vendas: T[], filtro: string[]): T[] {
  return filtro.length === 0 ? vendas : vendas.filter(v => filtro.includes(statusDaVenda(v)))
}

export function totalDoRelatorio(vendas: { valor: string }[]): number {
  return vendas.reduce((a, v) => a + (Number(v.valor) || 0), 0)
}

// Mesma conta da lista (30 dias para trás, em UTC). O achado de fuso fica em issue própria.
export function dataPadraoDoRelatorio(agora: Date): string {
  const d = new Date(agora)
  d.setDate(d.getDate() - 30)
  return d.toISOString().split('T')[0]
}

// Escopo de lojas da lista de vendas e da impressão (#505): admin vê todas as lojas do grupo
// ativo; os outros, só a própria loja. Única regra, usada pelas duas telas.
const PAPEIS_DE_TODAS_AS_LOJAS = ['admin_geral', 'admin_socio']

export function ehAdminDeLojas(papel: string): boolean {
  return PAPEIS_DE_TODAS_AS_LOJAS.includes(papel)
}

export function lojasPermitidas(usuario: { papel: string; lojaId: string | null }, lojaIdsGrupo: string[]): string[] {
  if (ehAdminDeLojas(usuario.papel)) return lojaIdsGrupo
  return usuario.lojaId ? [usuario.lojaId] : []
}

// Filtros que a lista e a impressão mandam para listarVendas. A URL é a mesma nas duas telas.
export type ParamsDaLista = {
  loja?: string; modelo?: string; vendedor?: string; q?: string; nf?: string; de?: string; ate?: string; conc?: string
}

export function filtrosDaLista(params: ParamsDaLista, permitidas: string[], agora: Date) {
  return {
    lojaId: lojasDoFiltro(params.loja, permitidas),
    modeloId: listaDoParametro(params.modelo),
    vendedorId: listaDoParametro(params.vendedor),
    chassiBusca: params.q,
    notaFiscal: params.nf,
    dataInicio: params.de ?? dataPadraoDoRelatorio(agora),
    dataFim: params.ate,
  }
}
