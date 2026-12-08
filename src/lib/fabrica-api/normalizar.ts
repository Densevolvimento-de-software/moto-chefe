/**
 * Normaliza as respostas da API da fábrica para o formato de documento/item do MOVA e classifica
 * status. Funções puras: quem grava no banco é a sincronização por loja.
 */
import type { GarantiaApi, GarantiaResumoApi, PedidoApi, PedidoResumoApi } from './cliente'

export type TipoDocumentoFabrica = 'compra' | 'garantia'
export type DocumentoFabrica = {
  tipo: TipoDocumentoFabrica; numero: number; status: string; statusPagamento: string | null
  tipoEntrega: string | null; codigoRastreio: string | null; valorTotal: number | null; criadoNaFabrica: string
}
export type ItemDocumentoFabrica = {
  posicao: number; produtoId: number; produtoNome: string; quantidade: number
  precoUnitario: number | null; status: string | null; chassi: string | null
  notaFiscal: string | null; descricao: string | null
}

// Minúsculo, sem acento, espaços simples. Acento quebrado da API (U+FFFD) passa como veio.
export function statusChaveado(status: string): string {
  return status.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, ' ')
}

export const chegou = (status: string): boolean => ['retirado', 'entregue'].includes(statusChaveado(status))
export const cancelado = (status: string): boolean => ['cancelado', 'cancelada'].includes(statusChaveado(status))

export function docDePedido(p: PedidoResumoApi): DocumentoFabrica {
  return {
    tipo: 'compra', numero: p.numero, status: p.status, statusPagamento: p.payment_status,
    tipoEntrega: p.tipo_entrega, codigoRastreio: p.codigo_rastreio, valorTotal: p.valor_total, criadoNaFabrica: p.criado_em,
  }
}

export function docDeGarantia(g: GarantiaResumoApi): DocumentoFabrica {
  return {
    tipo: 'garantia', numero: g.numero, status: g.status, statusPagamento: null,
    tipoEntrega: g.tipo_entrega, codigoRastreio: g.codigo_rastreio, valorTotal: null, criadoNaFabrica: g.criado_em,
  }
}

export function itensDePedido(p: PedidoApi): ItemDocumentoFabrica[] {
  return p.itens.map((i, posicao) => ({
    posicao, produtoId: i.produto_id, produtoNome: i.produto_nome, quantidade: i.quantidade,
    precoUnitario: i.preco_unitario, status: i.status, chassi: null, notaFiscal: null, descricao: null,
  }))
}

export function itensDeGarantia(g: GarantiaApi): ItemDocumentoFabrica[] {
  return g.itens.map((i, posicao) => ({
    posicao, produtoId: i.produto_id, produtoNome: i.produto_nome, quantidade: i.quantidade,
    precoUnitario: null, status: i.status, chassi: i.chassi, notaFiscal: i.nota_fiscal, descricao: i.descricao,
  }))
}
