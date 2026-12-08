// Teste de banco: a consulta real do cron de limpeza (array como parâmetro, sem virar "($1,$2)::text[]").
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let referenciados: typeof import('./comprovante-sinal-referenciados')['comprovantesSinalReferenciados']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ comprovantesSinalReferenciados: referenciados } = await import('./comprovante-sinal-referenciados'))
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

async function demandaComDoisCaminhos() {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CSREF', nome: suf, cnpj: suf })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', comGrupo: true })
  const caminhos = [`demandas/${base.grupoId}/${randomUUID()}.pdf`, `demandas/${base.grupoId}/${randomUUID()}.jpg`]
  await execRows(sql`insert into demandas (modelo, cor, loja_id, solicitante_id, sinal_recebido, comprovantes_sinal)
    values ('CSREF modelo', 'PRETA', ${base.lojaId}, ${vendedor}, true, ${sql.param(caminhos)}::text[])`)
  return caminhos
}

test('um caminho referenciado volta', async () => {
  const [a, b] = await demandaComDoisCaminhos()
  assert.deepEqual([...await referenciados([a])], [a])
  assert.deepEqual([...await referenciados([b])], [b])
})

test('vários caminhos: só os referenciados voltam, o solto não', async () => {
  const [a, b] = await demandaComDoisCaminhos()
  const solto = `demandas/${randomUUID()}/${randomUUID()}.jpg`
  assert.deepEqual([...await referenciados([a, solto, b])].sort(), [a, b].sort())
})

test('caminho sem demanda não volta; lista vazia devolve vazio', async () => {
  assert.equal((await referenciados([`demandas/${randomUUID()}/x.jpg`])).size, 0)
  assert.equal((await referenciados([])).size, 0)
})
