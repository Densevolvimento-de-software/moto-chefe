'use server'
import { getUsuarioLogado } from '@/lib/auth'
import { grupoAtivoDaRequisicao } from '@/lib/grupo'
import { exigirLiberacaoAcao } from '@/lib/liberacao-gradual-uso'
import { podeAcessarComLiberacao } from '@/lib/navegacao-servidor'
import { acao, RecusaUsuario } from '@/lib/resultado-action'

// Sem gravação nem log: só prova que a ação recusa com a liberação desligada. O grupo sai do servidor.
export async function rodarTesteLiberacao() {
  return acao(async () => {
    const usuario = await getUsuarioLogado()
    await exigirLiberacaoAcao(usuario, 'liberacao_de_teste')
    if (!(await podeAcessarComLiberacao(usuario, '/liberacao-teste'))) throw new RecusaUsuario('Sem permissão')
    return (await grupoAtivoDaRequisicao(usuario)).nome
  })
}
