import { and, desc, eq, ne, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { travarGrupo } from '@/lib/cnpj-da-loja-cadastro'
import { cnpjsGrupo, grupos, logAcoes } from '@/lib/db/schema'
import type { EnviosAoContador } from '@/lib/notas-contador'
import { notasParaBaixar, type NotaEmitida } from '@/lib/queries/notas-emitidas'
import { RecusaUsuario } from '@/lib/resultado-action'
import { ehUuid } from '@/lib/uuid'

type Executor = Pick<typeof db, 'select' | 'selectDistinctOn' | 'update'>

/** `contaId` null só para admin_geral; fora isso, o grupo precisa ser da Conta, conferido na própria consulta. */
type GrupoDaConta = { grupoId: string; contaId: string | null }

const doGrupo = (g: GrupoDaConta) =>
  and(eq(grupos.id, g.grupoId), g.contaId === null ? undefined : eq(grupos.contaId, g.contaId))

/** Ao contador vai só produção, autorizadas e canceladas (#402), qualquer que seja o filtro da tela; com `cnpjGrupoId`, só as desse CNPJ (#629). */
export async function notasParaContador(filtro: GrupoDaConta & { de: string; ate: string; cnpjGrupoId?: string }, exec: Executor = db): Promise<NotaEmitida[]> {
  return notasParaBaixar({ ...filtro, ambiente: 'Producao' }, { situacao: 'todas', ids: [] }, exec)
}

/** O e-mail do contador de cada CNPJ do grupo, pelo id da linha (#629). Grupo de outra Conta devolve `{}`, como o grupo sem CNPJ. */
export async function emailsDoContador(g: GrupoDaConta, exec: Executor = db): Promise<Record<string, string | null>> {
  const linhas = await exec.select({ id: cnpjsGrupo.id, email: cnpjsGrupo.emailContador })
    .from(cnpjsGrupo).innerJoin(grupos, eq(grupos.id, cnpjsGrupo.grupoId)).where(doGrupo(g))
  return Object.fromEntries(linhas.map(l => [l.id, l.email]))
}

/**
 * Grava o e-mail na linha do CNPJ; sendo ela a única do grupo, também em `grupos` (escrita dupla da etapa A, que a 0254 tira). Não usa
 * `copiarCnpjUnicoParaOGrupo`, que regravaria CNPJ e razão do grupo num simples envio. A contagem de CNPJs roda com o grupo travado, para
 * um 2º CNPJ criado na mesma hora não ficar sem o e-mail. false: o CNPJ não é do grupo ou o grupo não é da Conta (nada gravado).
 */
export async function salvarEmailDoContador(
  c: GrupoDaConta & { cnpjGrupoId: string; email: string },
  exec: Pick<typeof db, 'select' | 'update' | 'transaction'> = db,
): Promise<boolean> {
  return exec.transaction(async tx => {
    const grupo = await travarGrupo(tx, c.grupoId).catch(e => { if (e instanceof RecusaUsuario) return null; throw e })
    if (!grupo || (c.contaId !== null && grupo.contaId !== c.contaId) || !ehUuid(c.cnpjGrupoId)) return false
    const gravados = await tx.update(cnpjsGrupo).set({ emailContador: c.email })
      .where(and(eq(cnpjsGrupo.id, c.cnpjGrupoId), eq(cnpjsGrupo.grupoId, c.grupoId))).returning({ id: cnpjsGrupo.id })
    if (gravados.length === 0) return false
    const [outro] = await tx.select({ id: cnpjsGrupo.id }).from(cnpjsGrupo)
      .where(and(eq(cnpjsGrupo.grupoId, c.grupoId), ne(cnpjsGrupo.id, c.cnpjGrupoId))).limit(1)
    if (!outro) await tx.update(grupos).set({ emailContador: c.email }).where(eq(grupos.id, c.grupoId))
    return true
  })
}

/**
 * O último envio de cada CNPJ do grupo e o último sem CNPJ no detalhe (`antigo`: de antes da separação por CNPJ, #629), numa consulta
 * só: `distinct on` pela chave do detalhe, o mais recente de cada uma.
 */
export async function enviosAoContador(g: GrupoDaConta, exec: Executor = db): Promise<EnviosAoContador> {
  const cnpj = sql<string | null>`${logAcoes.detalhe}->>'cnpjGrupoId'`
  const linhas = await exec
    .selectDistinctOn([cnpj], { cnpjGrupoId: cnpj, em: logAcoes.criadoEm, detalhe: logAcoes.detalhe })
    .from(logAcoes)
    .innerJoin(grupos, eq(grupos.id, logAcoes.grupoId))
    .where(and(eq(logAcoes.tipo, 'notas_enviadas_contador'), doGrupo(g)))
    .orderBy(cnpj, desc(logAcoes.criadoEm))
  const envios: EnviosAoContador = { porCnpj: {}, antigo: null }
  for (const l of linhas) {
    const d = l.detalhe ?? {}
    const envio = { em: l.em.toISOString(), para: String(d.para ?? '?'), notas: Number(d.notas ?? 0) }
    if (l.cnpjGrupoId) envios.porCnpj[l.cnpjGrupoId] = envio
    else envios.antigo = envio
  }
  return envios
}
