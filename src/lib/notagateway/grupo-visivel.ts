import { and, eq, inArray, or } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos } from '@/lib/db/schema'
import { identidadeDeOrigem, podeUsuarioVerGrupo } from '@/lib/grupo'
import { ehUuid } from '@/lib/uuid'

/**
 * O grupo que `podeUsuarioVerGrupo` aceita para o usuário, ou null: outra Conta, grupo inexistente e id que não é uuid dão o mesmo null. É a
 * regra das ações do painel (regra fiscal, logo, situação na NG), mais larga que a lista de Notas fiscais: aceita todo grupo liberado ao
 * admin_rede e grupo inativo. A Conta devolvida é a do grupo (o admin_geral não tem Conta), para os helpers de CNPJ.
 * A Conta vai no `where`: grupo de outra Conta que não foi liberado ao usuário nem chega ao servidor, e `podeUsuarioVerGrupo` decide o resto (loja, `grupos_acesso`).
 */
export async function grupoQueOUsuarioVe(usuario: Parameters<typeof podeUsuarioVerGrupo>[0], grupoId: string, exec: Pick<typeof db, 'select'> = db) {
  if (!ehUuid(grupoId)) return null
  // A identidade de origem, como em `podeUsuarioVerGrupo`: na persona do admin_rede o `contaId` da requisição é o da Conta dona do grupo liberado.
  const { papel, contaId, gruposLiberados = [] } = identidadeDeOrigem(usuario)
  const daConta = papel === 'admin_geral' ? undefined : or(contaId ? eq(grupos.contaId, contaId) : undefined, inArray(grupos.id, gruposLiberados.map(l => l.grupoId)))
  const [g] = await exec.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(and(eq(grupos.id, grupoId), daConta)).limit(1)
  return g && (await podeUsuarioVerGrupo(usuario, g.id, exec)) ? g : null
}
