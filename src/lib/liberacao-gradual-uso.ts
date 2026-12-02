// As três formas de usar uma Liberação gradual no servidor (#363): menu, página e ação decidem todas por
// liberadaParaGrupo (#361), com o grupo ativo da sessão. Desligada vale "não encontrado" na página e a
// mesma frase na ação, para todo papel: nada diz que a função existe para outro grupo.
import { notFound } from 'next/navigation'
import { grupoAtivoDaRequisicao, UsuarioSemGrupo } from '@/lib/grupo'
import type { ChaveLiberacao } from '@/lib/liberacao-gradual-lista'
import { MENSAGEM_LIBERACAO_DESLIGADA } from '@/lib/liberacao-gradual-regra'
import { liberadaParaGrupo } from '@/lib/liberacao-gradual'
import { RecusaUsuario } from '@/lib/resultado-action'

type UsuarioDaSessao = Parameters<typeof grupoAtivoDaRequisicao>[0]

export async function liberadaNaSessao(usuario: UsuarioDaSessao, chave: ChaveLiberacao): Promise<boolean> {
  // Sem grupo (login da fábrica, sócio sem loja nem grupos de acesso) falha fechado: desligada, e o layout abre do mesmo jeito.
  // Qualquer outra falha (banco, loja inexistente) estoura: não vira "o item sumiu".
  const grupo = await grupoAtivoDaRequisicao(usuario).catch(e => {
    if (e instanceof UsuarioSemGrupo) return null
    throw e
  })
  return grupo !== null && liberadaParaGrupo(chave, grupo.id)
}

/** Primeira linha da página: desligada é a tela de "não encontrado", inclusive para admin_geral. */
export async function exigirLiberacaoPagina(usuario: UsuarioDaSessao, chave: ChaveLiberacao): Promise<void> {
  if (!(await liberadaNaSessao(usuario, chave))) notFound()
}

/**
 * Início da Server Action SEM registro: desligada recusa com a frase única, antes de qualquer outra
 * checagem. Ação sobre registro (venda, OS, peça) decide pelo grupo da loja do registro, com
 * liberadaParaLoja (ADR-0022), não por esta função.
 */
export async function exigirLiberacaoAcao(usuario: UsuarioDaSessao, chave: ChaveLiberacao): Promise<void> {
  if (!(await liberadaNaSessao(usuario, chave))) throw new RecusaUsuario(MENSAGEM_LIBERACAO_DESLIGADA)
}
