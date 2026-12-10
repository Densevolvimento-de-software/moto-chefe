// Migração 0229 (#684): previsões gravadas antes da correção guardam o horário digitado como se fosse UTC,
// e a migração soma 3h. O teste roda o SQL do arquivo numa transação que se desfaz, sobre uma tabela
// `ordens_servico` temporária (só desta conexão): não segura linha da tabela real, que os outros arquivos do
// test:db usam. Prova: +3h nas linhas com previsão, NULL continua NULL e a coluna é timestamptz.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
before(async () => { ({ db, execRows } = await import('@/lib/db')) })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const MIGRACAO = readFileSync('src/lib/db/migrations/0229_os_previsao_horario_brasilia.sql', 'utf8')

class Desfazer extends Error {}

test('a previsão da OS é timestamptz: a soma de 3h acontece no instante', async () => {
  const [coluna] = await execRows(sql`
    select data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'ordens_servico' and column_name = 'data_previsao'`)
  assert.equal(coluna.data_type, 'timestamp with time zone')
})

test('a migração soma 3h nas previsões gravadas e deixa a previsão nula como nula', async () => {
  await assert.rejects(db.transaction(async tx => {
    await tx.execute(sql.raw('create temp table ordens_servico (id int primary key, data_previsao timestamptz)'))
    await tx.execute(sql.raw(`insert into ordens_servico values
      (1, '2026-12-10T14:00:00Z'), (2, '2026-12-10T23:30:00Z'), (3, null)`))
    await tx.execute(sql.raw(MIGRACAO))
    const linhas = ((await tx.execute(sql.raw(`select id,
      to_char(data_previsao at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as previsao
      from ordens_servico order by id`))) as unknown as { rows: { id: number; previsao: string | null }[] }).rows
    assert.deepEqual(linhas, [
      { id: 1, previsao: '2026-12-10T17:00' },
      { id: 2, previsao: '2026-12-11T02:30' },
      { id: 3, previsao: null },
    ])
    throw new Desfazer()
  }), Desfazer)
})
