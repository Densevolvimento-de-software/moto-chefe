import { ehUuid } from '@/lib/uuid'

// Limites técnicos do pedido; os mesmos valem como check no banco (migração 0217).
export const MAX_ITENS_ORCAMENTO = 100
export const MAX_CLIENTE_ORCAMENTO = 120
export const QUANTIDADE_MAXIMA = 9999
export const VALOR_MAXIMO = 999_999.99

export type PedidoOrcamento = {
  /** Só a escolha do admin entre as lojas do grupo; quem resolve a loja é o servidor. */
  lojaId?: string | null
  cliente: string
  itens: { pecaId: string; quantidade: number; valorUnitario?: number }[]
}
export type PedidoValido = {
  cliente: string | null
  itens: { pecaId: string; quantidade: number; valorUnitario: number | null }[]
}
export type ResultadoPedido = { ok: true; pedido: PedidoValido } | { ok: false; erro: string }

const recusa = (erro: string): ResultadoPedido => ({ ok: false, erro })
const doisDecimais = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6

/**
 * Aceita só o que o orçamento usa, campo a campo: o que vier a mais no pedido não passa. O valor do item só vale
 * para quem pode definir preço; para os outros é descartado sem erro (a venda de peça faz o mesmo).
 */
export function validarPedidoOrcamento(p: PedidoOrcamento, { podeDefinirPreco }: { podeDefinirPreco: boolean }): ResultadoPedido {
  if (typeof p.cliente !== 'string') return recusa('Nome do cliente inválido')
  const cliente = p.cliente.trim()
  if (cliente.length > MAX_CLIENTE_ORCAMENTO) return recusa(`Nome do cliente muito longo (máximo ${MAX_CLIENTE_ORCAMENTO} caracteres)`)
  if (!Array.isArray(p.itens) || p.itens.length === 0) return recusa('Adicione ao menos um item')
  if (p.itens.length > MAX_ITENS_ORCAMENTO) return recusa(`Orçamento com itens demais (máximo ${MAX_ITENS_ORCAMENTO})`)

  const itens: PedidoValido['itens'] = []
  for (const i of p.itens) {
    if (typeof i.pecaId !== 'string' || !ehUuid(i.pecaId)) return recusa('Peça não encontrada')
    const q = i.quantidade
    if (typeof q !== 'number' || !Number.isInteger(q) || q < 1 || q > QUANTIDADE_MAXIMA) {
      return recusa(`Quantidade inválida: use um número inteiro de 1 a ${QUANTIDADE_MAXIMA}`)
    }
    let valorUnitario: number | null = null
    if (podeDefinirPreco && i.valorUnitario != null) {
      const v = i.valorUnitario
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > VALOR_MAXIMO || !doisDecimais(v)) return recusa('Valor unitário inválido')
      valorUnitario = v
    }
    itens.push({ pecaId: i.pecaId, quantidade: q, valorUnitario })
  }
  return { ok: true, pedido: { cliente: cliente || null, itens } }
}
