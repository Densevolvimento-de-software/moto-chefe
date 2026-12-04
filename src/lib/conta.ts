import { and, asc, eq, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { agendamentos, clientes, contas, grupos, gruposLiberados, lojas, ordensServico, usuarios, vendas, vendasPecas } from '@/lib/db/schema'

type Executor = Pick<typeof db, 'select'>

// Conta (ADR-0018): o que vale "entre grupos" (exceção nominal do Cesar, grupos de
// aprovação, lista de todas as lojas) vale só dentro da Conta do usuário.
// Sem next/headers, para ser testado contra o banco.

export async function grupoEstaNaConta(grupoId: string, contaId: string | null, exec: Executor = db): Promise<boolean> {
  if (!contaId) return false
  const [g] = await exec.select({ contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId)).limit(1)
  return g?.contaId === contaId
}

// admin_geral (da plataforma, sem Conta) vê as lojas ativas de todas as Contas.
export async function listarLojasAtivasDaConta(
  usuario: { papel: string; contaId: string | null },
  exec: Executor = db,
): Promise<{ id: string; nome: string }[]> {
  const consulta = exec
    .select({ id: lojas.id, nome: lojas.nome })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
  if (usuario.papel === 'admin_geral') return consulta.where(eq(lojas.ativa, true)).orderBy(asc(lojas.nome))
  if (!usuario.contaId) return []
  return consulta.where(and(eq(lojas.ativa, true), eq(grupos.contaId, usuario.contaId))).orderBy(asc(lojas.nome))
}

// Nome das Contas, para o seletor mostrar a Conta dona ao lado do grupo liberado (#517).
export async function nomesDasContas(ids: string[], exec: Executor = db): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const linhas = await exec.select({ id: contas.id, nome: contas.nome }).from(contas).where(inArray(contas.id, [...new Set(ids)]))
  return new Map(linhas.map(l => [l.id, l.nome]))
}

// Lojas do grupo como subconsulta: o grupo entra dentro da consulta de quem usa.
export function lojasDoGrupo(grupoId: string) {
  return db.select({ id: lojas.id }).from(lojas).where(eq(lojas.grupoId, grupoId))
}

// Lojas da Conta como subconsulta, para filtrar registros com inArray(x.lojaId, ...).
export function lojasDaConta(contaId: string) {
  return db.select({ id: lojas.id }).from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId)).where(eq(grupos.contaId, contaId))
}

// Lojas da Conta com o grupo de cada uma, para juntar o grupo na consulta. Separada de lojasDaConta porque
// inArray aceita uma coluna só, e lojasDaConta devolve só o id.
export function lojasDaContaComGrupo(contaId: string) {
  return db.select({ id: lojas.id, grupoId: lojas.grupoId }).from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId)).where(eq(grupos.contaId, contaId))
}

// A coluna `contaId` do catálogo (peças, serviços) bate com a Conta da loja, dentro da consulta. A coluna
// fica fora da subconsulta, então casa com a tabela de quem consulta e não com grupos.conta_id.
export function contaDaLojaNaColuna(coluna: AnyPgColumn, lojaId: string): SQL {
  return sql`${coluna} = (select g.conta_id from lojas l join grupos g on g.id = l.grupo_id where l.id = ${lojaId})`
}

// Usuário da Conta: o `conta_id` bate. Marcação em grupos_acesso de outra Conta não vale (ADR-0018).
export function usuarioDaConta(contaId: string): SQL {
  return eq(usuarios.contaId, contaId)
}

// Usuário da Conta para ligar ou exibir: conta_id da Conta ou loja dela (funcionário de loja pode ter só loja_id).
export function usuarioOuLojaDaConta(contaId: string): SQL {
  return or(usuarioDaConta(contaId), inArray(usuarios.lojaId, lojasDaConta(contaId)))!
}

// Escopo de lojas de quem consulta: as da Conta, ou só as do grupo liberado na persona do
// admin_rede (#517), que nunca vê outro grupo da Conta dona.
export type EscopoDoUsuario = { contaId: string | null; grupoLiberado?: string | null }

// Grupos que quem consulta pode ler: na persona do admin_rede (#517), só o grupo liberado; senão, os da Conta
// (os liberados de outra Conta entram em grupo.ts, com comLiberados).
// Regra única: grupoNoEscopo (aqui), a lista de grupos (grupo.ts) e o logo do DANFE (logo-danfe.ts) usam esta função.
export type EscopoDeGruposDoUsuario = { tipo: 'persona'; grupoId: string } | { tipo: 'conta'; contaId: string | null }

export function escopoDeGruposDoUsuario(usuario: EscopoDoUsuario): EscopoDeGruposDoUsuario {
  return usuario.grupoLiberado
    ? { tipo: 'persona', grupoId: usuario.grupoLiberado }
    : { tipo: 'conta', contaId: usuario.contaId }
}

export function lojasDoEscopo(usuario: EscopoDoUsuario) {
  if (usuario.grupoLiberado) return lojasDoGrupo(usuario.grupoLiberado)
  if (!usuario.contaId) return db.select({ id: lojas.id }).from(lojas).where(sql`false`)
  return lojasDaConta(usuario.contaId)
}

// Filtro de loja de um registro buscado pelo id: admin_geral vê todas (undefined); quem tem Conta, só as
// lojas do escopo dele; sem Conta, nada (null: quem chama responde "não encontrado").
export function lojaNoEscopo(usuario: EscopoDoUsuario & { papel: string }, coluna: AnyPgColumn): SQL | undefined | null {
  if (usuario.papel === 'admin_geral') return undefined
  return usuario.contaId ? inArray(coluna, lojasDoEscopo(usuario)) : null
}

// Grupo e entrada mínima da reserva (#283) da loja de um registro lido pelo id, com a Conta no where
// (lojaNoEscopo). Loja de outra Conta, sem Conta ou inexistente: null, a mesma resposta nos três.
export async function lojaDoEscopo(usuario: EscopoDoUsuario & { papel: string }, lojaId: string, exec: Executor = db) {
  const doEscopo = lojaNoEscopo(usuario, lojas.id)
  if (doEscopo === null) return null
  const [loja] = await exec
    .select({ grupoId: lojas.grupoId, entradaMinimaPct: lojas.entradaMinimaReservaPct })
    .from(lojas)
    .where(and(eq(lojas.id, lojaId), doEscopo))
    .limit(1)
  return loja ?? null
}

// O grupo está no escopo de quem consulta: o da persona, ou qualquer um da Conta.
export async function grupoNoEscopo(grupoId: string, usuario: EscopoDoUsuario, exec: Executor = db): Promise<boolean> {
  const escopo = escopoDeGruposDoUsuario(usuario)
  if (escopo.tipo === 'persona') return grupoId === escopo.grupoId
  return grupoEstaNaConta(grupoId, escopo.contaId, exec)
}

// Clientes que quem consulta ou grava vê: os da Conta. Na persona do admin_rede (#517), só os
// que têm venda, venda de peças, OS ou agendamento nas lojas do grupo liberado (decisão do Luis).
export function clientesDoEscopo(contaId: string, usuario: EscopoDoUsuario): SQL {
  const daConta = eq(clientes.contaId, contaId)
  if (!usuario.grupoLiberado) return daConta
  const doGrupo = lojasDoEscopo(usuario)
  const movimentou = [vendas, vendasPecas, ordensServico, agendamentos].map(t =>
    inArray(clientes.id, db.select({ id: t.clienteId }).from(t).where(and(isNotNull(t.clienteId), inArray(t.lojaId, doGrupo)))))
  return and(daConta, or(...movimentou))!
}

// Conta da loja de um registro (venda, OS): é a dona do cliente que ele cria ou atualiza.
export async function contaDaLoja(lojaId: string, exec: Executor = db): Promise<string> {
  const [r] = await exec
    .select({ contaId: grupos.contaId })
    .from(lojas)
    .innerJoin(grupos, eq(grupos.id, lojas.grupoId))
    .where(eq(lojas.id, lojaId))
    .limit(1)
  if (!r) throw new Error('Loja não encontrada')
  return r.contaId
}

// "Cód. Bling" e "Apelidos na NF" só para a Conta que usa Bling (#476, adendo ao ADR-0018):
// algum grupo da Conta tem as duas credenciais que src/lib/bling.ts exige (vazio não conta). Dado do banco,
// nunca nome ou CNPJ. Recebe o grupo (ativo) e olha só os grupos da mesma Conta.
export async function contaDoGrupoUsaBling(grupoId: string, exec: Executor = db): Promise<boolean> {
  const daConta = exec.select({ contaId: grupos.contaId }).from(grupos).where(eq(grupos.id, grupoId))
  const [comBling] = await exec.select({ id: grupos.id }).from(grupos)
    .where(and(inArray(grupos.contaId, daConta), sql`coalesce(${grupos.blingClientId}, '') <> ''`, sql`coalesce(${grupos.blingClientSecret}, '') <> ''`))
    .limit(1)
  return !!comBling
}

// Nome de quem lançou ou enviou um registro do grupo, para exibir. Aparece quem é da Conta do grupo
// (conta_id ou loja da Conta), o admin_geral e quem teve o grupo liberado (admin_rede, #517), mesmo
// revogado ou com outro papel hoje: autoria é histórico (decisão do Luis, 18/11/2026). Marcação em
// grupos_acesso não conta (ADR-0018).
export async function nomesDeUsuariosVisiveis(
  grupo: { id: string; contaId: string },
  ids: string[],
  exec: Executor = db,
): Promise<Map<string, string>> {
  if (!ids.length) return new Map()
  const liberados = exec.select({ id: gruposLiberados.usuarioId }).from(gruposLiberados).where(eq(gruposLiberados.grupoId, grupo.id))
  const linhas = await exec.select({ id: usuarios.id, nome: usuarios.nome }).from(usuarios)
    .where(and(
      inArray(usuarios.id, [...new Set(ids)]),
      or(
        usuarioOuLojaDaConta(grupo.contaId),
        eq(usuarios.papel, 'admin_geral'),
        inArray(usuarios.id, liberados),
      ),
    ))
  return new Map(linhas.map(l => [l.id, l.nome]))
}
