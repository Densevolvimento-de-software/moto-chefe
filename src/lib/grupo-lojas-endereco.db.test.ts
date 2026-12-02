// A lista de lojas do grupo ativo devolve o endereço (a folha do orçamento de peças imprime) e continua só do grupo:
// o endereço da loja de outra Conta nunca sai.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

type Db = typeof import('@/lib/db')
let db: Db['db']
let listarLojasDoGrupoAtivo: typeof import('./grupo').listarLojasDoGrupoAtivo
const PREFIXO = 'LOJAEND423'
let contaA: Base
let contaB: Base

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarLojasDoGrupoAtivo } = await import('./grupo'))
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000425' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000426' }))
  await db.execute(sql`update lojas set endereco = 'Rua da Conta A, 100' where id = ${contaA.lojaId}`)
  await db.execute(sql`update lojas set endereco = 'Rua da Conta B, 200' where id = ${contaB.lojaId}`)
})

after(async () => {
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds: [contaA.contaId, contaB.contaId], prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
})

test('devolve o endereço das lojas do grupo ativo e nada da outra Conta', async () => {
  const doA = await listarLojasDoGrupoAtivo(sessaoDe(contaA, 'aux_adm', randomUUID()))
  assert.deepEqual(doA.map(l => [l.id, l.endereco]), [[contaA.lojaId, 'Rua da Conta A, 100']])
  const doB = await listarLojasDoGrupoAtivo(sessaoDe(contaB, 'aux_adm', randomUUID()))
  assert.deepEqual(doB.map(l => [l.id, l.endereco]), [[contaB.lojaId, 'Rua da Conta B, 200']])
})
