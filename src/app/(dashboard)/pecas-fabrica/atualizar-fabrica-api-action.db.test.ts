// Teste de banco: Postgres descartável. "Atualizar" da API da fábrica (PR 1): aux_adm lê só a própria loja, admin_socio o
// grupo ativo e nunca a loja de outra Conta; vendedor é recusado. Fronteira mockada: login, cookie do grupo, revalidatePath
// e o cliente HTTP da fábrica (cada chave de teste responde só pela loja a que pertence).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearLoja, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'
import * as clienteReal from '@/lib/fabrica-api/cliente'
import { pedidoDetalhe36798, pedidoResumo36798 } from '@/lib/fabrica-api/exemplos-api.test-data'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

let sessao: Sessao
const chavesUsadas: string[] = []
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } }),
  mock.module('@/lib/fabrica-api/cliente', { namedExports: {
    ...clienteReal,
    criarClienteFabricaApi: (chave: string) => {
      chavesUsadas.push(chave)
      return {
        listarPedidos: async () => [pedidoResumo36798],
        detalhePedido: async () => pedidoDetalhe36798,
        listarGarantias: async () => [],
        detalheGarantia: async () => { throw new Error('não deveria chegar') },
      }
    },
  } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let atualizarFabricaApiAction: typeof import('./atualizar-fabrica-api-action')['atualizarFabricaApiAction']
let cifrarChave: typeof import('@/lib/fabrica-api/chave')['cifrarChave']

const PREFIXO = 'ATUFAPI'
let A: Base
let B: Base
let lojaA2: string

const CHAVE_A1 = 'chave-falsa-atufapi-a1'
const CHAVE_A2 = 'chave-falsa-atufapi-a2'
const CHAVE_B = 'chave-falsa-atufapi-b1'

const definirChave = (lojaId: string, chave: string) =>
  db.execute(sql`update lojas set fabrica_api_chave = ${cifrarChave(chave)} where id = ${lojaId}`)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrarChave } = await import('@/lib/fabrica-api/chave'))
  ;({ atualizarFabricaApiAction } = await import('./atualizar-fabrica-api-action'))
  A = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '55555555000191' }))
  B = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '66666666000191' }))
  lojaA2 = await db.transaction(tx => semearLoja(tx, A.grupoId, `A2 Loja ${PREFIXO}`))
  await definirChave(A.lojaId, CHAVE_A1)
  await definirChave(lojaA2, CHAVE_A2)
  await definirChave(B.lojaId, CHAVE_B)
})

after(async () => {
  const contaIds = [A.contaId, B.contaId]
  const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
  await db.execute(sql`delete from fabrica_documento_itens where documento_id in (select id from fabrica_documentos where grupo_id in ${grupos})`)
  await db.execute(sql`delete from fabrica_documentos where grupo_id in ${grupos}`)
  await db.execute(sql`delete from fabrica_api_sync_loja where grupo_id in ${grupos}`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const documentosDe = async (lojaId: string) =>
  ((await db.execute(sql`select count(*)::int as n from fabrica_documentos where loja_id = ${lojaId}`)) as unknown as { rows: { n: number }[] }).rows[0].n

test('aux_adm atualiza só a própria loja; as outras da Conta e a Conta B ficam de fora', async () => {
  sessao = sessaoDe(A, 'aux_adm', 'aux-atufapi')
  chavesUsadas.length = 0
  const r = await atualizarFabricaApiAction()
  assert.deepEqual(r.map(x => x.lojaId), [A.lojaId])
  assert.equal(r[0].status, 'ok')
  assert.deepEqual(chavesUsadas, [CHAVE_A1])
  assert.equal(await documentosDe(lojaA2), 0)
  assert.equal(await documentosDe(B.lojaId), 0)
})

test('admin_socio da Conta A lê as lojas do grupo ativo, nunca a loja da Conta B', async () => {
  sessao = sessaoDe(A, 'admin_socio', 'socio-atufapi', { lojaId: null, gruposAcesso: [A.grupoId] })
  chavesUsadas.length = 0
  const r = await atualizarFabricaApiAction()
  assert.deepEqual(r.map(x => x.lojaId).sort(), [A.lojaId, lojaA2].sort())
  assert.ok(r.every(x => x.status === 'ok'))
  assert.ok(!chavesUsadas.includes(CHAVE_B), 'a chave da Conta B não é usada')
  assert.equal(await documentosDe(B.lojaId), 0)
  const [sync] = ((await db.execute(sql`select count(*)::int as n from fabrica_api_sync_loja where loja_id = ${B.lojaId}`)) as unknown as { rows: { n: number }[] }).rows
  assert.equal(sync.n, 0)
})

test('vendedor é recusado e nada é lido', async () => {
  sessao = sessaoDe(A, 'vendedor', 'vend-atufapi')
  chavesUsadas.length = 0
  await assert.rejects(atualizarFabricaApiAction(), { message: 'Sem permissão' })
  assert.deepEqual(chavesUsadas, [])
})
