import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { cargos, lojas, usuarios } from '@/lib/db/schema'
import { lojasDoGrupo, usuarioOuLojaDaConta } from '@/lib/conta'
import { getGrupoAtivo, listarGruposVisiveis, visaoSoDoGrupoAtivo } from '@/lib/grupo'
import { papelEfetivoSql } from '@/lib/papel-efetivo'
import { pessoasComGrupoSemRotulo, rotularPessoas } from '@/lib/usuarios-dos-grupos-visiveis'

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

// Cargo conta pelo papel base e papel extra conta como o principal: senão o filtro esconde quem vende de fato.
export const filtroDePapeis = (papeis?: readonly Papel[]) => papeis
  ? or(sql`(${papelEfetivoSql()})::text = any(${sql.param([...papeis])}::text[])`, papelExtraEm(papeis))
  : undefined

export async function listarUsuariosDoGrupo(
  grupoId: string,
  filtro: { papeis?: readonly Papel[]; usuarioId?: string } = {},
  exec: Executor = db,
): Promise<{ id: string; nome: string; lojaId: string | null }[]> {
  // Só ativos: a lista alimenta filtros e a escolha de quem criar um registro.
  return exec
    .select({ id: usuarios.id, nome: usuarios.nome, lojaId: usuarios.lojaId })
    .from(usuarios)
    .leftJoin(cargos, eq(cargos.id, usuarios.cargoId))
    .where(and(usuarioDoGrupo(grupoId), eq(usuarios.ativo, true), filtroDePapeis(filtro.papeis), filtro.usuarioId ? eq(usuarios.id, filtro.usuarioId) : undefined))
    .orderBy(usuarios.nome)
}

type UsuarioDosGrupos = Parameters<typeof listarGruposVisiveis>[0]

// Pessoas (#471, #473) da tela com filtro de grupo. O conjunto sai do usuário, pela regra da tela
// (listarGruposVisiveis), e não de quem chama. admin_geral vê as do grupo ativo (visaoSoDoGrupoAtivo, em grupo.ts).
export async function listarUsuariosDaVisao(
  usuario: UsuarioDosGrupos,
  filtro: { papeis?: readonly Papel[] } = {},
  exec: Executor = db,
) {
  return rotularPessoas(await listarPessoasSemRotuloDaVisao(usuario, filtro, exec))
}

// As mesmas pessoas, com o grupo de cada uma e o nome sem rótulo: quem lista decide o rótulo (rotularPessoas).
export async function listarPessoasSemRotuloDaVisao(
  usuario: UsuarioDosGrupos,
  filtro: { papeis?: readonly Papel[] } = {},
  exec: Executor = db,
) {
  const grupos = visaoSoDoGrupoAtivo(usuario)
    ? [await getGrupoAtivo(usuario)]
    : await listarGruposVisiveis(usuario, undefined, exec)
  return usuariosDosGrupos(grupos, filtro, exec)
}

type Grupo = Awaited<ReturnType<typeof listarGruposVisiveis>>[number]

async function usuariosDosGrupos(grupos: Grupo[], filtro: { papeis?: readonly Papel[] }, exec: Executor) {
  if (grupos.length === 0) return []
  const linhas = await exec
    .select({ id: usuarios.id, nome: usuarios.nome, lojaId: usuarios.lojaId, grupoDaLoja: lojas.grupoId, gruposAcesso: usuarios.gruposAcesso })
    .from(usuarios)
    .leftJoin(cargos, eq(cargos.id, usuarios.cargoId))
    .leftJoin(lojas, eq(lojas.id, usuarios.lojaId))
    .where(and(or(...grupos.map(g => usuarioDoGrupo(g.id))), eq(usuarios.ativo, true), filtroDePapeis(filtro.papeis)))
    .orderBy(usuarios.nome)
  return pessoasComGrupoSemRotulo(linhas.map(l => ({ ...l, gruposAcesso: l.gruposAcesso ?? [] })), grupos)
}
