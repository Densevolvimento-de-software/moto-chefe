import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { grupos } from '@/lib/db/schema'
import { podeUsuarioVerGrupo } from '@/lib/grupo'
import { ehUuid } from '@/lib/uuid'

/**
 * O grupo que `podeUsuarioVerGrupo` aceita para o usuário, ou null: outra Conta, grupo inexistente e id que não é uuid dão o mesmo null. É a
 * regra das ações do painel (regra fiscal, logo, situação na NG), mais larga que a lista de Notas fiscais: aceita todo grupo liberado ao
 * admin_rede e grupo inativo. A Conta devolvida é a do grupo (o admin_geral não tem Conta), para os helpers de CNPJ.
 */
export async function grupoQueOUsuarioVe(usuario: Parameters<typeof podeUsuarioVerGrupo>[0], grupoId: string, exec: Pick<typeof db, 'select'> = db) {
  const [g] = ehUuid(grupoId) ? await exec.select({ id: grupos.id, contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).limit(1) : []
  return g && (await podeUsuarioVerGrupo(usuario, g.id, exec)) ? g : null
}
