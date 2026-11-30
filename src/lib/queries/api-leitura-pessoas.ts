// Consulta da API de pessoas (#324, ADR-0021). Lê várias Contas de propósito, sem sessão: as lojas e as Contas que saem
// e a regra de pessoa ficam dentro da consulta. As colunas saem só pelo mapeamento puro em @/lib/api-leitura-pessoas.
// As funções de regra recebem a tabela do usuário e a do cargo: o padrão é a da própria lista; a OS passa o alias do técnico.
import { and, asc, eq, gt, inArray, or, sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { db } from '@/lib/db'
import { cargos, lojas, usuarios } from '@/lib/db/schema'
import { contasQueSaem, lojasQueSaem } from '@/lib/queries/api-leitura'
import { cortarPagina, TAMANHO_DA_PAGINA } from '@/lib/api-leitura-pagina'
import { papelExtraEm } from '@/lib/usuarios-do-grupo'
import {
  codificarCursorDePessoas, linhaDaPessoa, PAPEIS_DE_PESSOA, type LinhaPessoaBanco, type PessoaDaApi,
} from '@/lib/api-leitura-pessoas'

/** Colunas que a regra usa: da tabela de usuários ou de um alias dela (a OS usa o alias do técnico). */
type TabelaDeUsuario = { id: AnyPgColumn; nome: AnyPgColumn; papel: AnyPgColumn; papeisExtras: AnyPgColumn; contaId: AnyPgColumn; lojaId: AnyPgColumn }
type TabelaDeCargo = { papelBase: AnyPgColumn }

/** Papel efetivo em SQL: cargo vale o papel base do cargo, como papelEfetivo. Exige a tabela do cargo no FROM (LEFT JOIN). */
export const papelEfetivoSql = (u: TabelaDeUsuario = usuarios, c: TabelaDeCargo = cargos) =>
  sql<string>`(case when ${u.papel} = 'cargo' then ${c.papelBase} else ${u.papel} end)`

/** O principal efetivo é um papel de pessoa: única expressão desse teste, usada por papelDePessoaSql e pelo WHERE. */
const principalEhPessoaSql = (u: TabelaDeUsuario, c: TabelaDeCargo) =>
  sql`(${papelEfetivoSql(u, c)})::text = any(${sql.param([...PAPEIS_DE_PESSOA])}::text[])`

/**
 * Papel de pessoa em SQL, espelho de papelDePessoa: o principal efetivo se for de pessoa; senão o primeiro extra que for.
 * admin_geral nunca entra, com o extra que tiver. Nulo se nenhum é de pessoa.
 */
export const papelDePessoaSql = (u: TabelaDeUsuario = usuarios, c: TabelaDeCargo = cargos) => sql<string | null>`(case when (${papelEfetivoSql(u, c)})::text = 'admin_geral' then null
  when ${principalEhPessoaSql(u, c)} then (${papelEfetivoSql(u, c)})::text
  else (select t.e::text from unnest(${u.papeisExtras}) with ordinality as t(e, ord)
    where t.e::text = any(${sql.param([...PAPEIS_DE_PESSOA])}::text[]) order by t.ord limit 1) end)`

/**
 * "É pessoa que sai" em SQL, espelho de ehPessoaQueSai. Entra quem tem papel de pessoa (principal ou extra; a mesma regra
 * da lista de vendedor, papelExtraEm). Sócio entra pela Conta; os outros pela loja. Nulo de papelDePessoaSql não entra.
 */
export const pessoaQueSaiSql = (u: TabelaDeUsuario = usuarios, c: TabelaDeCargo = cargos) => and(
  or(principalEhPessoaSql(u, c), papelExtraEm(PAPEIS_DE_PESSOA, u)),
  or(
    and(sql`${papelDePessoaSql(u, c)} = 'admin_socio'`, inArray(u.contaId, contasQueSaem())),
    and(sql`${papelDePessoaSql(u, c)} <> 'admin_socio'`, inArray(u.lojaId, lojasQueSaem())),
  ),
)

/**
 * Id e nome de uma pessoa como saem numa venda ou numa OS: só quando é pessoa que sai (a mesma regra de Pessoas);
 * senão os dois saem nulos. Exige a tabela do cargo no FROM.
 */
export const pessoaQueSaiCamposSql = (u: TabelaDeUsuario = usuarios, c: TabelaDeCargo = cargos) => ({
  id: sql<string | null>`(case when ${pessoaQueSaiSql(u, c)} then ${u.id} else null end)`,
  nome: sql<string | null>`(case when ${pessoaQueSaiSql(u, c)} then ${u.nome} else null end)`,
})

/**
 * Uma página de pessoas, depois do cursor (id). Quem saiu (ativo falso) continua. A loja do sócio nem sai da consulta:
 * a coluna dela vem nula, então loja não marcada de sócio não chega à memória da resposta.
 */
export async function listarPessoasDaApi(
  cursor: { i: string } | null,
): Promise<{ pessoas: PessoaDaApi[]; proximaPagina: string | null }> {
  const linhas: LinhaPessoaBanco[] = await db
    .select({
      id: usuarios.id,
      nome: usuarios.nome,
      papel: usuarios.papel,
      ativo: usuarios.ativo,
      papeisExtras: usuarios.papeisExtras,
      cargoNome: cargos.nome,
      cargoPapelBase: cargos.papelBase,
      lojaId: sql<string | null>`(case when ${papelDePessoaSql()} = 'admin_socio' then null else ${lojas.id} end)`,
      lojaNome: sql<string | null>`(case when ${papelDePessoaSql()} = 'admin_socio' then null else ${lojas.nome} end)`,
    })
    .from(usuarios)
    .leftJoin(lojas, eq(usuarios.lojaId, lojas.id))
    .leftJoin(cargos, eq(usuarios.cargoId, cargos.id))
    .where(and(pessoaQueSaiSql(), cursor ? gt(usuarios.id, cursor.i) : undefined))
    .orderBy(asc(usuarios.id))
    .limit(TAMANHO_DA_PAGINA + 1)

  const pagina = cortarPagina(linhas)
  const ultima = pagina.linhas[pagina.linhas.length - 1]
  return {
    pessoas: pagina.linhas.map(linhaDaPessoa),
    proximaPagina: pagina.temMais && ultima ? codificarCursorDePessoas({ i: ultima.id }) : null,
  }
}
