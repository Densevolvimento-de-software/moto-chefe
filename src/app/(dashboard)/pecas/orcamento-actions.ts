'use server'
import type { ResultadoAction } from '@/lib/resultado-action'
import type { FiltrosDaLista, ListaDeOrcamentos } from './orcamentos-pecas-listar'
import { getUsuarioLogado } from '@/lib/auth'
import { exigirLiberacaoAcao } from '@/lib/liberacao-gradual-uso'
import type { PedidoOrcamento } from '@/lib/orcamento-pecas-pedido'
import type { DadosDaFolha } from '@/lib/orcamento-pecas'
import { acao, RecusaUsuario } from '@/lib/resultado-action'
import { gravarOrcamentoPecas } from './gravar-orcamento-pecas'
import { listarOrcamentosPecas } from './orcamentos-pecas-listar'
import { lerOrcamentoPecas } from './orcamentos-pecas-ler'
import { podeVenderPeca } from './papeis'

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

// Lista da aba Orçamentos (#421, 3b-1). Login, liberação e papel no início; a consulta mora em orcamentos-pecas-listar.
export async function listarOrcamentosPecasAction(filtros: FiltrosDaLista = {}): Promise<ResultadoAction<ListaDeOrcamentos>> {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    await exigirLiberacaoAcao(usuario, 'orcamento_pecas')
    if (!podeVenderPeca(usuario.papel)) throw new RecusaUsuario('Sem permissão')
    return listarOrcamentosPecas(usuario, filtros)
  })
}

// Reabrir (3b-1): login e papel aqui; a liberação é pela loja do registro, dentro de lerOrcamentoPecas.
export async function lerOrcamentoPecasAction(id: string): Promise<ResultadoAction<DadosDaFolha>> {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    if (!podeVenderPeca(usuario.papel)) throw new RecusaUsuario('Sem permissão')
    return lerOrcamentoPecas(usuario, id)
  })
}
