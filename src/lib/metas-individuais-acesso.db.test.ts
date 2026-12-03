// Teste de banco: a opção "metas individuais" do grupo ativo chega ao menu e à página (#443, D2). O mesmo admin, no
// mesmo grupo, vê o item e abre a rota só com a opção ligada; desligada, ou sem grupo ativo, nem um nem outro.
// Fronteira mockada: quem está logado (cliente do Supabase) e o cookie do grupo ativo.
import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let logadoComo: string | null = null
let cookieGrupo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
  headers: async () => new Headers(),
} })

let db: typeof import('@/lib/db')['db']
let getUsuarioLogado: typeof import('@/lib/auth')['getUsuarioLogado']
let podeAcessarComLiberacao: typeof import('@/lib/navegacao-servidor')['podeAcessarComLiberacao']
let itensDoUsuario: typeof import('@/lib/navegacao-servidor')['itensDoUsuario']
let ROTA: string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ getUsuarioLogado } = await import('@/lib/auth'))
  ;({ podeAcessarComLiberacao, itensDoUsuario } = await import('@/lib/navegacao-servidor'))
  ;({ ROTA_DEFINIR_METAS_INDIVIDUAIS: ROTA } = await import('@/lib/metas-individuais'))
})
afterEach(() => { logadoComo = null; cookieGrupo = null })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const ID_DO_ITEM = 'definir-metas-individuais'

async function semearAdmin(comGrupo: boolean) {
  const base: Base = await semearContaBase(db, { prefixo: 'MAC', nome: sufixo(), cnpj: cnpj() })
  const admin = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: `adm-${sufixo()}`, comConta: true, comGrupo, semLoja: !comGrupo })
  return { base, admin }
}

const ligar = (grupoId: string, ligada: boolean) =>
  db.execute(sql`update grupos set metas_individuais_ligadas = ${ligada} where id = ${grupoId}`)

test('opção ligada: o admin_socio do grupo abre a rota e vê o item no menu', async () => {
  const { base, admin } = await semearAdmin(true)
  await ligar(base.grupoId, true)
  logadoComo = admin
  cookieGrupo = base.grupoId
  const usuario = await getUsuarioLogado()
  assert.equal(await podeAcessarComLiberacao(usuario, ROTA), true)
  assert.ok((await itensDoUsuario(usuario)).some(i => i.id === ID_DO_ITEM), 'item ausente do menu')
})

test('opção desligada no mesmo grupo: o mesmo admin não abre a rota e não vê o item', async () => {
  const { base, admin } = await semearAdmin(true)
  await ligar(base.grupoId, false)
  logadoComo = admin
  cookieGrupo = base.grupoId
  const usuario = await getUsuarioLogado()
  assert.equal(await podeAcessarComLiberacao(usuario, ROTA), false)
  assert.equal((await itensDoUsuario(usuario)).some(i => i.id === ID_DO_ITEM), false)
})

test('sem grupo ativo: vale desligada, a rota não abre e o item não aparece', async () => {
  const { admin } = await semearAdmin(false)
  logadoComo = admin
  const usuario = await getUsuarioLogado()
  assert.equal(await podeAcessarComLiberacao(usuario, ROTA), false)
  assert.equal((await itensDoUsuario(usuario)).some(i => i.id === ID_DO_ITEM), false)
})
