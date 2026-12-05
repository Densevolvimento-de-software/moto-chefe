import { randomUUID } from 'node:crypto'
import { sql, type SQL } from 'drizzle-orm'

/** Mensagem que o trigger levanta: o teste a procura no log do servidor para provar qual INSERT falhou. */
export const MENSAGEM_DA_FALHA = 'falha forçada para o teste'

/**
 * Faz o INSERT na tabela falhar quando a condição (sobre `new`) vale: falha real do banco, no meio da transação.
 * Devolve quem desfaz. O nome da função é aleatório, para os arquivos de banco que rodam em paralelo.
 */
export async function falharInsertQuando(exec: { execute(query: SQL): Promise<unknown> }, tabela: string, condicao: string) {
  const nome = `falha_${randomUUID().replace(/-/g, '')}`
  await exec.execute(sql.raw(`create function ${nome}() returns trigger language plpgsql as $f$
    begin if ${condicao} then raise exception '${MENSAGEM_DA_FALHA}'; end if; return new; end $f$`))
  await exec.execute(sql.raw(`create trigger ${nome} before insert on ${tabela} for each row execute function ${nome}()`))
  return async () => {
    await exec.execute(sql.raw(`drop trigger if exists ${nome} on ${tabela}`))
    await exec.execute(sql.raw(`drop function if exists ${nome}()`))
  }
}
