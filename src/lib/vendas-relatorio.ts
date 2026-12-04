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

// Regras de loja de Vendas, sem banco. O escopo e o filtro das duas telas (lista e impressão) saem de vendas-escopo.ts.
const PAPEIS_DE_TODAS_AS_LOJAS = ['admin_geral', 'admin_socio']
const PAPEIS_DO_GRUPO_INTEIRO = ['aux_adm']

export function ehAdminDeLojas(papel: string): boolean {
  return PAPEIS_DE_TODAS_AS_LOJAS.includes(papel)
}

export function lojasPermitidas(usuario: { papel: string; lojaId: string | null }, lojaIdsGrupo: string[]): string[] {
  if (veTodasAsLojas(usuario.papel)) return lojaIdsGrupo
  return usuario.lojaId ? [usuario.lojaId] : []
}

// aux_adm vê e escolhe as lojas do grupo ativo (459, 02/12). Uma regra só: escopo da lista, impressão e chip.
export function ehAuxDoGrupoInteiro(papel: string): boolean {
  return PAPEIS_DO_GRUPO_INTEIRO.includes(papel)
}

// Quem vê as lojas do escopo inteiro: sócio, admin e aux_adm. A página, o escopo e a impressão usam esta função.
export function veTodasAsLojas(papel: string): boolean {
  return ehAdminDeLojas(papel) || ehAuxDoGrupoInteiro(papel)
}

// Valor da URL e do chip que quer dizer "todas as lojas do escopo" (o aux_adm escolhe no chip).
export const TODAS_AS_LOJAS = 'todas'

// Lojas que a lista de Vendas e os contadores usam: a escolha do chip ("todas" é o escopo inteiro); sem ela,
// o padrão do chip (a própria loja, para quem vê um grupo só); sem esse, o escopo.
export function lojasDaListaDeVendas(escolhidas: string[], lojaIdPadrao: string | null, escopo: string[]): string[] {
  if (escolhidas.includes(TODAS_AS_LOJAS)) return escopo
  if (escolhidas.length) return escolhidas
  if (lojaIdPadrao) return [lojaIdPadrao]
  return escopo
}

// Chip de loja: "Todas as lojas" fica sozinha, e escolher uma loja tira "Todas". `anterior` é o que o chip mostrava.
export function escolhaDoChipDeLojas(anterior: string[], nova: string[]): string[] {
  const ganhouTodas = nova.includes(TODAS_AS_LOJAS) && !anterior.includes(TODAS_AS_LOJAS)
  return ganhouTodas ? [TODAS_AS_LOJAS] : nova.filter(id => id !== TODAS_AS_LOJAS)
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
