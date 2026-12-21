// Migração 0267 (#634, PR 6a): a coluna `despesa_lida_em` nasce nula e a migração copia, para o grupo já convertido, a marca de Despesas do grupo
// (`despesas_of_sync_status`) nas contas com "Sim" em Despesas que foram respondidas até a conversão. O teste roda o SQL do arquivo numa transação que se
// desfaz, sobre tabelas temporárias de mesmo nome (só desta conexão): não segura linha da tabela real, que os outros arquivos do test:db usam.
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

const MIGRACAO = readFileSync('src/lib/db/migrations/0267_open_finance_despesa_lida_em.sql', 'utf8')

class Desfazer extends Error {}

test('a coluna é timestamptz, nula e sem valor padrão: conta nunca lida por Despesas começa do "Desde"', async () => {
  const [coluna] = await execRows(sql`
    select data_type, is_nullable, column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'open_finance_contas' and column_name = 'despesa_lida_em'`)
  assert.deepEqual(coluna, { data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null })
})

const CONVERTIDO = '00000000-0000-4000-8000-0000000000c1'
const NAO_CONVERTIDO = '00000000-0000-4000-8000-0000000000c2'
const SEM_MARCA = '00000000-0000-4000-8000-0000000000c3'

test('a migração copia a marca do grupo só para as contas "Sim" respondidas até a conversão, e só em grupo convertido', async () => {
  await assert.rejects(db.transaction(async tx => {
    // Só as colunas que a migração lê; a coluna nova não existe nelas, é a migração que a cria.
    await tx.execute(sql.raw('create temp table open_finance_contas (id int primary key, grupo_id uuid, despesa boolean, respondido_em timestamptz)'))
    await tx.execute(sql.raw('create temp table open_finance_conversoes (grupo_id uuid primary key, convertido_em timestamptz)'))
    await tx.execute(sql.raw('create temp table despesas_of_sync_status (grupo_id uuid primary key, ultima_sincronizacao timestamptz)'))
    await tx.execute(sql.raw(`insert into open_finance_conversoes values
      ('${CONVERTIDO}', '2026-12-05T12:00:00Z'), ('${SEM_MARCA}', '2026-12-05T12:00:00Z')`))
    await tx.execute(sql.raw(`insert into despesas_of_sync_status values
      ('${CONVERTIDO}', '2026-12-08T10:00:00Z'), ('${NAO_CONVERTIDO}', '2026-12-08T11:00:00Z')`))
    await tx.execute(sql.raw(`insert into open_finance_contas values
      (1, '${CONVERTIDO}', true,  '2026-12-05T12:00:00Z'),
      (2, '${CONVERTIDO}', true,  '2026-12-05T11:00:00Z'),
      (3, '${CONVERTIDO}', true,  '2026-12-06T09:00:00Z'),
      (4, '${CONVERTIDO}', false, '2026-12-05T12:00:00Z'),
      (5, '${NAO_CONVERTIDO}', true, '2026-12-01T12:00:00Z'),
      (6, '${SEM_MARCA}', true, '2026-12-05T12:00:00Z')`))
    await tx.execute(sql.raw(MIGRACAO))
    const linhas = ((await tx.execute(sql.raw(`select id, to_char(despesa_lida_em at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as marca
      from open_finance_contas order by id`))) as unknown as { rows: { id: number; marca: string | null }[] }).rows
    assert.deepEqual(linhas, [
      { id: 1, marca: '2026-12-08T10:00' }, // respondida junto com a conversão (o mesmo now() da transação)
      { id: 2, marca: '2026-12-08T10:00' }, // respondida antes dela
      { id: 3, marca: null }, // respondida depois da conversão: pode ter virado "Sim" depois, lê desde o "Desde"
      { id: 4, marca: null }, // "Não" em Despesas
      { id: 5, marca: null }, // grupo ainda não convertido: o sync de hoje segue pela marca do grupo
      { id: 6, marca: null }, // convertido, mas o grupo nunca sincronizou Despesas
    ])
    throw new Desfazer()
  }), Desfazer)
})
