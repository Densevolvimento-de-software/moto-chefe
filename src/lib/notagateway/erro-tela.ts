import { unstable_rethrow } from 'next/navigation'
import { motivoDoErro } from '@/lib/erro-motivo'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ForaDaProducao, mensagemDeErroDaNg } from './ambiente'
import { NfeRecusada } from './client'

export const ERRO_GENERICO = 'Não foi possível concluir. Tente de novo.'

/** Começos das frases que o cliente da Nota Gateway monta só com as mensagens documentadas (client.ts); o resto do erro de lá pode ecoar dado interno. */
const FRASES_DA_NG = ['Falha ao consultar a nota: ', 'Falha ao consultar a carta de correção: ', 'Nota Gateway com erro interno (']

/**
 * Frase para a tela, ou null: só o que é nosso (RecusaUsuario), a recusa da Nota Gateway (NfeRecusada), a frase de ambiente
 * e as frases documentadas do cliente vão à tela. O resto (banco, rede, erro sem frase) vai ao log com `origem` e não à tela.
 */
export function fraseParaTela(err: unknown, podeAdministrarNf: boolean, origem: string): string | null {
  // Redirect (sessão expirada, conta desativada) e notFound do Next: lançados de dentro do try, têm que sair daqui.
  unstable_rethrow(err)
  const conhecido = err instanceof RecusaUsuario || err instanceof ForaDaProducao || err instanceof NfeRecusada
    || (err instanceof Error && FRASES_DA_NG.some(f => err.message.startsWith(f)))
  if (conhecido) return mensagemDeErroDaNg(err, podeAdministrarNf)
  console.error(origem, motivoDoErro(err))
  return null
}
