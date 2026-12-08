import { sql } from 'drizzle-orm'
import { execRows } from '@/lib/db'

/** Dentre os caminhos recebidos, os que alguma demanda guarda em comprovantes_sinal. */
export async function comprovantesSinalReferenciados(caminhos: string[]): Promise<Set<string>> {
  if (caminhos.length === 0) return new Set()
  const linhas = await execRows(
    sql`select c from demandas, unnest(comprovantes_sinal) c where comprovantes_sinal && ${sql.param(caminhos)}::text[] and c = any(${sql.param(caminhos)}::text[])`,
  )
  return new Set(linhas.map(l => l.c as string))
}
