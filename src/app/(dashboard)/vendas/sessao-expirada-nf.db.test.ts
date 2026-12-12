// Teste de banco: sessão expirada e conta desativada numa action de NF levam ao redirect, não a { ok: false } nem a aviso.
// Fronteira mockada: só o cliente do Supabase (quem está logado). getUsuarioLogado é o real: o redirect sai dele, como em produção.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY = 'a'.repeat(64)

// Quem está logado: o id do usuário no token, ou null (sessão expirada).
let logadoComo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })

type Db = typeof import('@/lib/db')
let db: Db['db']
let devolucao: typeof import('./devolucao-actions')
let nfePropria: typeof import('./nfe-propria-actions')
let cartas: typeof import('./cartas-correcao-actions')
const PREFIXO = 'SESSAOEXP'
let contaId = ''
let desativadoId = ''

before(async () => {
  ;({ db } = await import('@/lib/db'))
  devolucao = await import('./devolucao-actions')
  nfePropria = await import('./nfe-propria-actions')
  cartas = await import('./cartas-correcao-actions')
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: 'A', cnpj: cnpjDeTeste() })
  contaId = base.contaId
  desativadoId = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'desativado', comConta: true })
  await db.execute(sql`update usuarios set ativo = false where id = ${desativadoId}`)
})

after(async () => {
  await apagarContasSemeadas(db, { contaIds: [contaId], prefixo: PREFIXO })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// O redirect chega como erro com digest `NEXT_REDIRECT;<tipo>;<destino>;<status>;`. Action que o engole resolve sem erro e o teste falha.
async function redirecionaPara(promessa: Promise<unknown>, destino: string) {
  const erro = await promessa.then(() => null, (e: unknown) => e)
  const digest = (erro as { digest?: unknown } | null)?.digest
  assert.equal(typeof digest, 'string', 'a action respondeu em vez de redirecionar')
  assert.match(digest as string, new RegExp(`^NEXT_REDIRECT;\\w+;${destino};`))
}

test('sessão expirada: a consulta de devolução redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(devolucao.consultarDevolucaoAction(randomUUID()), '/login')
})

test('sessão expirada: a disponibilidade da NF própria redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(nfePropria.nfePropriaDisponivelAction(randomUUID()), '/login')
})

test('sessão expirada: a emissão da NF de saída redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(nfePropria.transmitirNfePropriaAction(randomUUID()), '/login')
})

test('sessão expirada: o cancelamento da NF de saída redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(nfePropria.cancelarNfePropriaAction(randomUUID(), 'motivo do cancelamento de teste'), '/login')
})

test('sessão expirada: a lista de cartas de correção redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(cartas.cartasDaNotaAction(randomUUID()), '/login')
})

test('sessão expirada: a emissão de carta de correção redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(cartas.emitirCartaCorrecaoAction(randomUUID(), 'texto da carta de correção de teste'), '/login')
})

test('sessão expirada: a reconsulta de carta de correção redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(cartas.reconsultarCartasAction(randomUUID()), '/login')
})

test('sessão expirada: o descarte de carta de correção redireciona ao login', async () => {
  logadoComo = null
  await redirecionaPara(cartas.descartarCartaAction(randomUUID(), randomUUID()), '/login')
})

test('conta desativada: a emissão de carta de correção redireciona à tela de conta desativada', async () => {
  logadoComo = desativadoId
  await redirecionaPara(cartas.emitirCartaCorrecaoAction(randomUUID(), 'texto da carta de correção de teste'), '/conta-desativada')
})

test('conta desativada: a consulta de devolução redireciona à tela de conta desativada', async () => {
  logadoComo = desativadoId
  await redirecionaPara(devolucao.consultarDevolucaoAction(randomUUID()), '/conta-desativada')
})
