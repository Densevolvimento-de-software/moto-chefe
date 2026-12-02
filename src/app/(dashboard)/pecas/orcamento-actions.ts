'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { exigirLiberacaoAcao } from '@/lib/liberacao-gradual-uso'
import type { PedidoOrcamento } from '@/lib/orcamento-pecas-pedido'
import { acao } from '@/lib/resultado-action'
import { gravarOrcamentoPecas } from './gravar-orcamento-pecas'

// Criação não tem registro, então a liberação vale para o grupo ativo da sessão (AGENTS.md, "Liberação gradual").
// A loja só passa se for do grupo ativo (gravarOrcamentoPecas), então o grupo da loja é o mesmo da liberação.
// Ordem: login, liberação, papel (dentro de gravarOrcamentoPecas, que também confere loja, peça e preço).
export async function gravarOrcamentoPecasAction(pedido: PedidoOrcamento) {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    await exigirLiberacaoAcao(usuario, 'orcamento_pecas')
    return gravarOrcamentoPecas(usuario, pedido)
  })
}
