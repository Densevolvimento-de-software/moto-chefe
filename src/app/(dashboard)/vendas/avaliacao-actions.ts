'use server'

import { getUsuarioLogado } from '@/lib/auth'
import { origemDaRequisicaoAtual } from '@/lib/log-acoes'
import { avaliacaoDaVendaParaGestor, gerarLinkAvaliacao } from '@/lib/avaliacao-atendimento/link'

// Avaliação de atendimento na venda. A regra (papel, loja, Conta, grupo ligado e "quem vendeu
// não vê") mora em src/lib/avaliacao-atendimento/link.ts; aqui só entra o login.

export async function lerAvaliacaoDaVendaAction(vendaId: string) {
  const usuario = await getUsuarioLogado()
  return avaliacaoDaVendaParaGestor(usuario, String(vendaId))
}

export async function gerarLinkAvaliacaoAction(vendaId: string) {
  const usuario = await getUsuarioLogado()
  return gerarLinkAvaliacao(usuario, String(vendaId), await origemDaRequisicaoAtual())
}
