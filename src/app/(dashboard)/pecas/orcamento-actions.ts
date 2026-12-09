'use server'
import { getUsuarioLogado } from '@/lib/auth'
import type { PedidoOrcamento } from '@/lib/orcamento-pecas-pedido'
import { acao } from '@/lib/resultado-action'
import { gravarOrcamentoPecas } from './gravar-orcamento-pecas'

// Ordem: login, papel (dentro de gravarOrcamentoPecas, que também confere loja, peça e preço).
export async function gravarOrcamentoPecasAction(pedido: PedidoOrcamento) {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    return gravarOrcamentoPecas(usuario, pedido)
  })
}
