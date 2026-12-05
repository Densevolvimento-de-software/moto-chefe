import { DrizzleQueryError } from 'drizzle-orm'

// Erros do Postgres que a tela trata pelo código, vindos direto do driver ou embrulhados pelo Drizzle (em `cause`).

type ErroPg = { code?: unknown; cause?: { code?: unknown }; message?: unknown }

/** Chave única do Postgres (23505): o registro já existe, inclusive na corrida entre duas gravações. */
export function ehChaveDuplicada(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false
  const { code, cause, message } = e as ErroPg
  const texto = typeof message === 'string' ? message : ''
  return code === '23505' || cause?.code === '23505' || texto.includes('unique') || texto.includes('duplicate key')
}

/**
 * Nome do índice único que o Postgres acusou, embrulhado pelo Drizzle em `cause`. Violação de outro tipo
 * (um check, por exemplo) não conta, mesmo que traga um nome de constraint.
 */
/**
 * Motivo do erro para a tela ou o log. O erro do Drizzle nunca sai com o SQL nem os params: vale a causa
 * do Postgres, e sem causa, a frase genérica.
 */
export function motivoDoErro(e: unknown): string {
  if (e instanceof DrizzleQueryError) return e.cause instanceof Error ? e.cause.message : 'erro sem causa do banco'
  return e instanceof Error ? e.message : String(e)
}

export function indiceDeUnicidade(e: unknown): string | undefined {
  const causa = (e as { cause?: { code?: unknown; constraint?: unknown } } | null)?.cause
  return causa?.code === '23505' && typeof causa.constraint === 'string' ? causa.constraint : undefined
}
