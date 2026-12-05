import { DrizzleQueryError } from 'drizzle-orm'

/**
 * Motivo do erro para a tela ou o log. O erro do Drizzle nunca sai com o SQL nem os params: vale a causa
 * do Postgres, e sem causa, a frase genérica.
 */
export function motivoDoErro(e: unknown): string {
  if (e instanceof DrizzleQueryError) return e.cause instanceof Error ? e.cause.message : 'erro sem causa do banco'
  return e instanceof Error ? e.message : String(e)
}
