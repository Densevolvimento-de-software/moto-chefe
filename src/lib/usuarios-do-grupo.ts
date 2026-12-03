import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { cargos, usuarios } from '@/lib/db/schema'
import { lojasDoGrupo, usuarioOuLojaDaConta } from '@/lib/conta'
import { papelEfetivoSql } from '@/lib/papel-efetivo'

type Executor = Pick<typeof db, 'select'>
type Papel = (typeof usuarios.papel.enumValues)[number]

// "Do grupo" = loja do usuário no grupo ou grupo no grupos_acesso, dentro da Conta do
// grupo: a mesma posse do seletor (podeVerGrupo). admin_geral sem loja fica de fora de propósito: lista global
// mostrava usuários de outros clientes do MOVA. Lojas do grupo em subconsulta: quem usa não precisa de join.
export const usuarioDoGrupo = (grupoId: string) => and(
  or(
    inArray(usuarios.lojaId, lojasDoGrupo(grupoId)),
    sql`${grupoId}::uuid = any(${usuarios.gruposAcesso})`,
  ),
  // Marcação de grupo de outra Conta não vale (ADR-0018, adendo de 21/10).
  sql`${usuarios.contaId} = (select conta_id from grupos where id = ${grupoId}::uuid)`,
)

// Usuário que um registro da Conta pode ligar (vendedor, mecânico): o da Conta, ou, na persona do
// admin_rede (#517), só o do grupo liberado, pela mesma função da lista da tela.
export const usuarioDoEscopo = ({ contaId, grupoLiberado }: { contaId: string; grupoLiberado: string | null }): SQL =>
  grupoLiberado ? usuarioDoGrupo(grupoLiberado)! : usuarioOuLojaDaConta(contaId)

/** Papel extra conta como o principal na lista do grupo: o usuário tem algum desses papéis em papeis_extras. */
export const papelExtraEm = (papeis: readonly string[], u: { papeisExtras: AnyPgColumn } = usuarios) => sql`${u.papeisExtras} && ${sql.param([...papeis])}::text[]`

export async function listarUsuariosDoGrupo(
  grupoId: string,
  filtro: { papeis?: readonly Papel[]; usuarioId?: string } = {},
  exec: Executor = db,
): Promise<{ id: string; nome: string; lojaId: string | null }[]> {
  // Cargo conta pelo papel base e papel extra conta como o principal: senão o filtro esconde
  // quem vende de fato. Só ativos: a lista alimenta filtros e a escolha de quem criar um registro.
  const doPapel = filtro.papeis
    ? or(sql`(${papelEfetivoSql()})::text = any(${sql.param([...filtro.papeis])}::text[])`, papelExtraEm(filtro.papeis))
    : undefined
  return exec
    .select({ id: usuarios.id, nome: usuarios.nome, lojaId: usuarios.lojaId })
    .from(usuarios)
    .leftJoin(cargos, eq(cargos.id, usuarios.cargoId))
    .where(and(usuarioDoGrupo(grupoId), eq(usuarios.ativo, true), doPapel, filtro.usuarioId ? eq(usuarios.id, filtro.usuarioId) : undefined))
    .orderBy(usuarios.nome)
}
