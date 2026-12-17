// Migração 0247 (#633): CNPJ obrigatório em maquininhas e conciliacoes_cartao, e a unicidade por grupo (0154 e 0182) sai.
// O teste roda o SQL do arquivo numa transação desfeita, sobre cópias TEMPORÁRIAS das duas tabelas (só desta conexão):
// os outros arquivos do test:db usam as tabelas reais, e DDL nelas seguraria um lock exclusivo que eles esperam
// (ver o cabeçalho de servicos-migracoes.db.test.ts). O estado do banco real depois das migrações está em
// src/lib/maquininhas.db.test.ts (sem CNPJ recusado; unicidade só por CNPJ).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { recusado, recusadoPorNulo, type Executor } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const MIGRACAO = readFileSync(join(process.cwd(), 'src/lib/db/migrations/0247_maquininha_cnpj_contrair.sql'), 'utf8')

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db

before(async () => { ({ db } = await import('@/lib/db')) })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await corpo(tx); throw new Desfazer() }), Desfazer)
}

// Cópias com o nome das tabelas reais: a migração não põe schema, então o SQL dela lê estas e não as reais. O estado é o de
// antes da 0247: CNPJ anulável, a constraint da 0154 em maquininhas e o índice da 0182 em conciliacoes_cartao.
async function estadoDeAntes(tx: Tx) {
  await tx.execute(sql`create temp table maquininhas (like public.maquininhas including defaults) on commit drop`)
  await tx.execute(sql`create temp table conciliacoes_cartao (like public.conciliacoes_cartao including defaults) on commit drop`)
  await tx.execute(sql`alter table pg_temp.maquininhas alter column cnpj_grupo_id drop not null,
    add constraint maquininhas_grupo_id_operadora_key unique (grupo_id, operadora)`)
  await tx.execute(sql`alter table pg_temp.conciliacoes_cartao alter column cnpj_grupo_id drop not null`)
  await tx.execute(sql`create unique index idx_conciliacoes_cartao_nsu on pg_temp.conciliacoes_cartao (grupo_id, operadora, nsu)
    where nsu is not null`)
}

const maquininha = (x: Executor, grupoId: string, cnpjGrupoId: string | null) =>
  x.execute(sql`insert into pg_temp.maquininhas (grupo_id, cnpj_grupo_id, nome, operadora) values (${grupoId}, ${cnpjGrupoId}, 'Stone', 'stone')`)
const linha = (x: Executor, grupoId: string, cnpjGrupoId: string | null, nsu: string) =>
  x.execute(sql`insert into pg_temp.conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, nsu, valor_bruto)
    values (${grupoId}, ${cnpjGrupoId}, 'stone', '2026-10-01', ${nsu}, 10)`)

test('com maquininha ou linha de cartão sem CNPJ, a migração falha dizendo quantas há em cada tabela', async () => {
  await emTransacaoDesfeita(async tx => {
    await estadoDeAntes(tx)
    const grupoId = randomUUID()
    await maquininha(tx, grupoId, null)
    await linha(tx, grupoId, null, 'NSU-1')
    await linha(tx, grupoId, null, 'NSU-2')
    // A recusa vem na causa: o erro do Drizzle repete o SQL inteiro na mensagem.
    await assert.rejects(tx.execute(sql.raw(MIGRACAO)),
      (e: unknown) => (e as { cause?: { message?: string } }).cause?.message === '0247: linhas sem CNPJ (maquininhas 1, conciliações 2)')
  })
})

test('sem linha sem CNPJ, a migração torna o CNPJ obrigatório nas duas tabelas e o grupo passa a aceitar a mesma operadora e o mesmo NSU em outro CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    await estadoDeAntes(tx)
    const grupoId = randomUUID()
    const [cnpjA, cnpjB] = [randomUUID(), randomUUID()]
    await maquininha(tx, grupoId, cnpjA)
    await linha(tx, grupoId, cnpjA, 'NSU-1')
    // Antes: a mesma operadora e o mesmo NSU em outro CNPJ do grupo são recusados pela unicidade por grupo.
    await recusado(tx, sp => maquininha(sp, grupoId, cnpjB), { codigo: '23505', constraint: 'maquininhas_grupo_id_operadora_key' })
    await recusado(tx, sp => linha(sp, grupoId, cnpjB, 'NSU-1'), { codigo: '23505', constraint: 'idx_conciliacoes_cartao_nsu' })

    await tx.execute(sql.raw(MIGRACAO))

    await maquininha(tx, grupoId, cnpjB)
    await linha(tx, grupoId, cnpjB, 'NSU-1')
    await recusadoPorNulo(tx, sp => maquininha(sp, grupoId, null), { tabela: 'maquininhas', coluna: 'cnpj_grupo_id' })
    await recusadoPorNulo(tx, sp => linha(sp, grupoId, null, 'NSU-3'), { tabela: 'conciliacoes_cartao', coluna: 'cnpj_grupo_id' })
  })
})
