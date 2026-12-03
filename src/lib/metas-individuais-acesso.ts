// Opção "metas individuais" na sessão (#443): o menu e a página decidem por ela pelo grupo ativo. Sem grupo
// (login da fábrica, sócio sem loja nem grupos de acesso) vale desligada, como na liberação gradual.
import { grupoAtivoDaRequisicao, UsuarioSemGrupo } from '@/lib/grupo'
import { grupoTemMetasIndividuais } from '@/lib/metas-individuais-opcao-banco'

type UsuarioDaSessao = Parameters<typeof grupoAtivoDaRequisicao>[0]

export async function opcaoLigadaNaSessao(usuario: UsuarioDaSessao): Promise<boolean> {
  const grupo = await grupoAtivoDaRequisicao(usuario).catch(e => {
    if (e instanceof UsuarioSemGrupo) return null
    throw e
  })
  if (!grupo) return false
  return grupoTemMetasIndividuais(grupo.id)
}
