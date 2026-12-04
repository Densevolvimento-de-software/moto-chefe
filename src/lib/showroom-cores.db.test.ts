// Cores do filtro do Showroom (#474, rodada 2): a lista sai da Conta do grupo ativo, como a lista de motos ao
// lado. Cor que só existe na Conta B não aparece na lista da Conta A, e o contrário. Dados gravados de verdade
// e apagados no after. Prefixo e CNPJs são deste teste (o test:db roda em paralelo).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'SRC546'

let db: typeof import('@/lib/db')['db']
let listarCoresDoShowroom: typeof import('@/lib/showroom-motos')['listarCoresDoShowroom']
let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarCoresDoShowroom } = await import('@/lib/showroom-motos'))
  a = await semearContaComMotos(db, P, 'CA', '54600000000101', '54600000000202')
  b = await semearContaComMotos(db, P, 'CB', '54600000000303', '54600000000404')
  const verdeA = await a.novaMoto('A', a.base.lojaId)
  await db.execute(sql`update motos set cor = 'VERDE-A' where id = ${verdeA}`)
  const roxoB = await b.novaMoto('B', b.base.lojaId)
  await db.execute(sql`update motos set cor = 'ROXO-B' where id = ${roxoB}`)
})

after(async () => {
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('cor que só existe na Conta B não aparece na lista de cores da Conta A', async () => {
  const cores = await listarCoresDoShowroom(a.base.contaId, null)
  assert.ok(cores.includes('VERDE-A'), 'a cor da própria Conta aparece')
  assert.ok(!cores.includes('ROXO-B'), 'a cor da Conta B não aparece')
})

test('a Conta B vê a cor dela e não a da Conta A', async () => {
  const cores = await listarCoresDoShowroom(b.base.contaId, null)
  assert.ok(cores.includes('ROXO-B'), 'a cor da própria Conta aparece')
  assert.ok(!cores.includes('VERDE-A'), 'a cor da Conta A não aparece')
})
