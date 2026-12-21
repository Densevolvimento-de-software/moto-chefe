import type { SQL } from 'drizzle-orm'
import type { db } from '@/lib/db'

/** O que a leitura de SQL cru precisa do banco: serve o `db` e a transação (`tx`) que o teste passa. */
export type Executor = Pick<typeof db, 'execute'>

/**
 * Linhas de um SQL cru. O `execute` do drizzle sobre `pg` devolve `{ rows }` em runtime, mas o tipo diz array:
 * o cast mora aqui, num ponto só. Recebe o executor (em vez de usar o `db` fixo, como o `execRows` de `@/lib/db`)
 * para a leitura caber dentro da transação do chamador.
 */
export async function linhas<T>(exec: Executor, q: SQL): Promise<T[]> {
  return ((await exec.execute(q)) as unknown as { rows: T[] }).rows
}
