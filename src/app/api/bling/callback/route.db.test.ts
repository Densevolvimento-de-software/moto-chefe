// Teste de banco: callback do OAuth do Bling (#1041). Os tokens recebidos são gravados cifrados, o Secret do grupo é lido aberto, e sem a chave mestra
// o code (de uso único) nem chega ao Bling. Fronteira simulada: sessão e fetch do Bling. Banco e rota rodam de verdade. Valores fictícios.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { blingConfig, grupos } from '@/lib/db/schema'
import { cnpjDeTeste, semearContaBase } from '@/test/semear-conta'
import { capturarErros } from '@/test/capturar-erros'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
const CHAVE = 'a'.repeat(64)
process.env.CERT_MASTER_KEY = CHAVE
process.env.BLING_REDIRECT_URI = 'https://exemplo.invalido/api/bling/callback'

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => ({ id: randomUUID(), papel: 'admin_geral' }) } })

let db: typeof import('@/lib/db')['db']
let cripto: typeof import('@/lib/cripto')
let GET: typeof import('./route')['GET']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  cripto = await import('@/lib/cripto')
  ;({ GET } = await import('./route'))
})
afterEach(() => {
  mock.restoreAll()
  process.env.CERT_MASTER_KEY = CHAVE
})
after(async () => {
  authMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const CLIENT_ID = 'cliente-callback-1041'
const SECRET = 'segredo-callback-1041'
const ACESSO = 'acesso-callback-1041'
const RENOVACAO = 'renovacao-callback-1041'

async function grupoComCredenciais(secretGravado: string) {
  const base = await semearContaBase(db, { prefixo: 'BLCB1041', nome: randomUUID(), cnpj: cnpjDeTeste() })
  await db.update(grupos).set({ blingClientId: CLIENT_ID, blingClientSecret: secretGravado }).where(eq(grupos.id, base.grupoId))
  return base.grupoId
}

const pedido = (grupoId: string) => new NextRequest('http://localhost/api/bling/callback?code=code-1041&state=estado-1041', {
  headers: { cookie: `bling_oauth_state=estado-1041; bling_oauth_grupo=${grupoId}` },
})

/** Fronteira do Bling: a troca do code devolve os tokens. Registra o que foi pedido. */
function fronteiraDoBling() {
  const chamadas: { autorizacao: string | undefined; corpo: string }[] = []
  mock.method(globalThis, 'fetch', async (_entrada: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ autorizacao: (init?.headers as Record<string, string>).Authorization, corpo: String(init?.body) })
    return Response.json({ access_token: ACESSO, refresh_token: RENOVACAO, expires_in: 3600 })
  })
  return chamadas
}

const gravado = async (grupoId: string) =>
  (await db.select({ acesso: blingConfig.accessToken, renovacao: blingConfig.refreshToken }).from(blingConfig).where(eq(blingConfig.grupoId, grupoId)))[0]

for (const [rotulo, secretGravado] of [['cifrado', () => cripto.cifrar(SECRET)], ['em texto puro (antigo)', () => SECRET]] as const) {
  test(`callback com o Secret ${rotulo}: troca o code com o Secret aberto e grava os tokens cifrados`, async () => {
    const grupoId = await grupoComCredenciais(secretGravado())
    const chamadas = fronteiraDoBling()
    const res = await GET(pedido(grupoId))
    assert.match(res.headers.get('location') ?? '', /\/admin\/bling\?ok=1$/)
    assert.equal(chamadas.length, 1)
    assert.equal(chamadas[0].autorizacao, `Basic ${Buffer.from(`${CLIENT_ID}:${SECRET}`).toString('base64')}`)
    assert.equal(new URLSearchParams(chamadas[0].corpo).get('code'), 'code-1041')
    const g = await gravado(grupoId)
    assert.equal(cripto.pacoteCifrado(g.acesso as string) && cripto.pacoteCifrado(g.renovacao as string), true)
    assert.equal(`${g.acesso}${g.renovacao}`.includes('callback'), false)
    assert.deepEqual([cripto.lerSegredo(g.acesso), cripto.lerSegredo(g.renovacao)], [ACESSO, RENOVACAO])
  })
}

test('callback sem a chave mestra: o code não é trocado e nada é gravado', async () => {
  const grupoId = await grupoComCredenciais(SECRET)
  const chamadas = fronteiraDoBling()
  capturarErros()
  delete process.env.CERT_MASTER_KEY
  const res = await GET(pedido(grupoId))
  assert.match(res.headers.get('location') ?? '', /\/admin\/bling\?erro=token$/)
  assert.equal(chamadas.length, 0)
  assert.equal(await gravado(grupoId), undefined)
})

test('callback com o Secret que não abre: volta para a tela do Bling sem trocar o code', async () => {
  process.env.CERT_MASTER_KEY = 'b'.repeat(64)
  const deOutraChave = cripto.cifrar(SECRET)
  process.env.CERT_MASTER_KEY = CHAVE
  const grupoId = await grupoComCredenciais(deOutraChave)
  const chamadas = fronteiraDoBling()
  const res = await GET(pedido(grupoId))
  assert.match(res.headers.get('location') ?? '', /\/admin\/bling\?erro=sem_credenciais$/)
  assert.equal(chamadas.length, 0)
  assert.equal(await gravado(grupoId), undefined)
})
