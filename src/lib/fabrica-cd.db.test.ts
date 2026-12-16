// Teste de banco: Postgres descartável. O portal da fábrica com um CD no grupo (#631, PR4, ADR-0030): o CD sem login não entra nos avisos
// "sem login" e "sem leitura", e o CD com login continua sendo lido, por causa das garantias antigas da conta. Só a fronteira de fora
// é simulada (o login no portal e o cookie do grupo ativo); lojas, grupo ativo e as consultas rodam de verdade.
import { before, after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearLoja } from '@/test/semear-conta'
import { PERSONAS, semearContaComCd, sessaoDaPersona, type ContaComCd } from '@/test/semear-loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

// Quem entrou no portal, na ordem em que entrou: é o que prova que o CD sem login nunca foi tentado.
const logins: string[] = []
const mocks = [
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('@/lib/fabrica-scraper', { namedExports: { loginFabrica: async ({ email }: { email: string }) => { logins.push(email); return { cookie: email } } } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let fabricaPorLoja: typeof import('./fabrica-por-loja')
let fabricaContas: typeof import('./fabrica-contas')
let pedidosFabrica: typeof import('./queries/pedidos-fabrica')
// A: loja com login, loja sem login e CD sem login. B: loja com login e CD com login.
let a: ContaComCd
let lojaSemLogin: string
let b: ContaComCd

const comLogin = (lojaId: string, email: string) =>
  db.execute(sql`update lojas set fabrica_email = ${email}, fabrica_senha = 'senha' where id = ${lojaId}`)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  fabricaPorLoja = await import('./fabrica-por-loja')
  fabricaContas = await import('./fabrica-contas')
  pedidosFabrica = await import('./queries/pedidos-fabrica')
  a = await semearContaComCd(db, { prefixo: 'CD631B' })
  lojaSemLogin = await semearLoja(db, a.grupoId, 'Loja sem login CD631B')
  b = await semearContaComCd(db, { prefixo: 'CD631B' })
  await comLogin(a.lojaId, 'loja-a@teste.invalid')
  await comLogin(b.lojaId, 'loja-b@teste.invalid')
  await comLogin(b.cdId!, 'cd-b@teste.invalid')
})

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const socio = (c: ContaComCd) => sessaoDaPersona(c, PERSONAS['admin_socio']) as Parameters<typeof fabricaContas.listarContasFabrica>[0] & Parameters<typeof fabricaPorLoja.paraCadaLojaNaFabrica>[0]

test('Garantias: o CD sem login não vira pendência "sem credencial", e a loja sem login continua nela', async () => {
  const { contas, semCredencial } = await fabricaContas.listarContasFabrica(socio(a))
  assert.deepEqual(contas.map(c => c.lojaId), [a.lojaId])
  assert.deepEqual(semCredencial, ['Loja sem login CD631B'])
})

test('Garantias: o CD com login vira conta do portal, e a loja dele também', async () => {
  const { contas, semCredencial } = await fabricaContas.listarContasFabrica(socio(b))
  assert.deepEqual(contas.map(c => c.lojaId).sort(), [b.lojaId, b.cdId!].sort())
  assert.deepEqual(semCredencial, [])
})

test('Peças e pedidos da fábrica: o CD sem login some da leitura por loja, e a loja sem login continua como "sem_credencial"', async () => {
  logins.length = 0
  const resultado = await fabricaPorLoja.paraCadaLojaNaFabrica(socio(a), async () => [])
  assert.deepEqual(resultado.map(r => [r.lojaId, r.status]).sort(), [[a.lojaId, 'ok'], [lojaSemLogin, 'sem_credencial']].sort())
  assert.deepEqual(logins, ['loja-a@teste.invalid'])
})

test('Peças e pedidos da fábrica: o CD com login é lido, como a loja dele', async () => {
  logins.length = 0
  const lidas: string[] = []
  const resultado = await fabricaPorLoja.paraCadaLojaNaFabrica(socio(b), async (_sessao, loja) => { lidas.push(loja.id); return [] })
  assert.deepEqual(resultado.map(r => [r.lojaId, r.status]).sort(), [[b.lojaId, 'ok'], [b.cdId!, 'ok']].sort())
  assert.deepEqual(lidas.sort(), [b.lojaId, b.cdId!].sort())
})

// Leitura que o cron já fez: as lojas comuns com login estão em dia; o resto nunca foi lida.
const lerComSucesso = (lojaId: string) => db.execute(sql`insert into fabrica_sync_loja (loja_id, status) values (${lojaId}, 'ok')`)
const nomeDa = async (lojaId: string) => ((await db.execute(sql`select nome from lojas where id = ${lojaId}`)) as unknown as { rows: { nome: string }[] }).rows[0].nome

test('Dashboard: o card dos pedidos não acusa "sem leitura" do CD sem login, mas acusa a loja sem login', async () => {
  await lerComSucesso(a.lojaId)
  const { lojasSemLeitura } = await pedidosFabrica.pedidosFabricaDoGrupo(a.grupoId)
  assert.deepEqual(lojasSemLeitura.map(l => l.loja), [await nomeDa(lojaSemLogin)])
})

test('Dashboard: o CD com login e sem leitura segue acusado, porque o login dele existe', async () => {
  await lerComSucesso(b.lojaId)
  const { lojasSemLeitura } = await pedidosFabrica.pedidosFabricaDoGrupo(b.grupoId)
  assert.deepEqual(lojasSemLeitura.map(l => l.loja), [await nomeDa(b.cdId!)])
})
