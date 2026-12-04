import { calcStatusMultiPagamento, type StatusConc } from './conciliacao-status'

// Quem imprime o relatório de vendas (#505). Admin de rede chega aqui como admin_socio
// (usuarioDaRede), então não aparece na lista.
const PAPEIS_QUE_IMPRIMEM = ['admin_geral', 'admin_socio', 'aux_adm']

export function podeImprimirRelatorioVendas(papel: string): boolean {
  return PAPEIS_QUE_IMPRIMEM.includes(papel)
}

export function listaDoParametro(valor?: string): string[] {
  return (valor ?? '').split(',').filter(Boolean)
}

// Status da venda para o filtro `conc`. A tabela da lista e o relatório usam esta mesma função.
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
// ativo; aux_adm escolhe qualquer loja do próprio grupo, como o estoque (459, 02/12); os outros,
// só a própria loja. Única regra, usada pelas duas telas.
const PAPEIS_DE_TODAS_AS_LOJAS = ['admin_geral', 'admin_socio']
const PAPEIS_DO_GRUPO_INTEIRO = ['aux_adm']

export function ehAdminDeLojas(papel: string): boolean {
  return PAPEIS_DE_TODAS_AS_LOJAS.includes(papel)
}

export function lojasPermitidas(usuario: { papel: string; lojaId: string | null }, lojaIdsGrupo: string[]): string[] {
  if (ehAdminDeLojas(usuario.papel) || ehAuxDoGrupoInteiro(usuario.papel)) return lojaIdsGrupo
  return usuario.lojaId ? [usuario.lojaId] : []
}

// aux_adm vê e escolhe as lojas do grupo ativo (459, 02/12). Uma regra só: escopo da lista, impressão e chip.
export function ehAuxDoGrupoInteiro(papel: string): boolean {
  return PAPEIS_DO_GRUPO_INTEIRO.includes(papel)
}

// Lojas que a lista de Vendas e os contadores usam: a escolha do chip; sem ela, a loja padrão do chip
// (a própria, para quem não é admin); sem essa, o escopo.
export function lojasDaListaDeVendas(escolhidas: string[], lojaIdPadrao: string | null, escopo: string[]): string[] {
  if (escolhidas.length) return escolhidas
  if (lojaIdPadrao) return [lojaIdPadrao]
  return escopo
}

// O aux_adm age só na própria loja (#404): cancelar, garantia e criar pedido. A tela esconde o botão e a action recusa.
export function podeAgirNaVendaDaLoja(usuario: { papel: string; lojaId: string | null }, lojaIdDaVenda: string): boolean {
  return usuario.papel !== 'aux_adm' || usuario.lojaId === lojaIdDaVenda
}

// Filtros que a lista e a impressão mandam para listarVendas. A URL é a mesma nas duas telas.
export type ParamsDaLista = {
  modelo?: string; vendedor?: string; q?: string; nf?: string; de?: string; ate?: string; conc?: string
}

// A loja vem de filtroDeLoja (lojas-dos-grupos-visiveis): uma só regra para opções e para a URL.
export function filtrosDaLista(params: ParamsDaLista, lojaIds: string[], agora: Date) {
  return {
    lojaId: lojaIds,
    modeloId: listaDoParametro(params.modelo),
    vendedorId: listaDoParametro(params.vendedor),
    chassiBusca: params.q,
    notaFiscal: params.nf,
    dataInicio: params.de ?? dataPadraoDoRelatorio(agora),
    dataFim: params.ate,
  }
}
