// Papel efetivo em SQL, espelho de papelEfetivo (@/lib/api-leitura-pessoas). Mora em src/lib e não na consulta da API:
// a lista do grupo usa a mesma regra, e importar a API dali criaria ciclo (a API importa usuarios-do-grupo).
import { sql } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import { cargos, usuarios } from '@/lib/db/schema'

/** Colunas que a regra usa: da tabela de usuários ou de um alias dela (a OS usa o alias do técnico). */
export type TabelaDeUsuario = { id: AnyPgColumn; nome: AnyPgColumn; papel: AnyPgColumn; papeisExtras: AnyPgColumn; contaId: AnyPgColumn; lojaId: AnyPgColumn }
export type TabelaDeCargo = { papelBase: AnyPgColumn }

/** Papel efetivo em SQL: cargo vale o papel base do cargo, como papelEfetivo. Exige a tabela do cargo no FROM (LEFT JOIN). */
export const papelEfetivoSql = (u: TabelaDeUsuario = usuarios, c: TabelaDeCargo = cargos) =>
  sql<string>`(case when ${u.papel} = 'cargo' then ${c.papelBase} else ${u.papel} end)`
