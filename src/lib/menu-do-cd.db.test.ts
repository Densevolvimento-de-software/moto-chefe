// Teste de banco: Postgres descartável. O menu de quem tem o CD como loja (#631, PR3, D3, ADR-0030): o getUsuarioLogado de
// verdade lê o tipo da loja do cadastro, e o menu e a rota que saem dele são os do CD nos papéis presos à loja; sócio e
// admin_geral seguem como sempre. O CD é semeado direto (tipo 'cd', sem CNPJ). Só a fronteira de fora é simulada: o login
// (Supabase), o cookie do grupo ativo e o redirect.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { getTableColumns, sql } from 'drizzle-orm'
import { semearUsuario } from '@/test/semear-conta'
import { PERSONAS, semearContaComCd, type ContaComCd } from '@/test/semear-loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let logadoComo: string | null = null
const mocks = [
  mock.module('@/lib/supabase/server', { namedExports: {
    createClient: async () => ({ auth: { getClaims: async () => ({ data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null }) } }),
  } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() } }),
  mock.module('next/navigation', { namedExports: { redirect: (destino: string) => { throw new Error(`redirect ${destino}`) } } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let getUsuarioLogado: typeof import('@/lib/auth')['getUsuarioLogado']
let navegacaoServidor: typeof import('@/lib/navegacao-servidor')
let usuarios: typeof import('@/lib/db/schema')['usuarios']
let c: ContaComCd

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ getUsuarioLogado } = await import('@/lib/auth'))
  navegacaoServidor = await import('@/lib/navegacao-servidor')
  ;({ usuarios } = await import('@/lib/db/schema'))
  c = await semearContaComCd(db, { prefixo: 'CD631N' })
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const entrar = (usuarioId: string) => { logadoComo = usuarioId; return getUsuarioLogado() }
const idDoMenu = async (u: Awaited<ReturnType<typeof getUsuarioLogado>>) => (await navegacaoServidor.itensDoUsuario(u)).map(i => i.id).sort()
const idDaPersona = (nome: keyof typeof PERSONAS) => c.usuarioIds[PERSONAS[nome].chave]

const MENU_DO_AUX_NO_CD = ['calendario', 'dashboard', 'meus-documentos', 'montagens', 'showroom', 'transferencias']
const MENU_DO_VENDEDOR_NO_CD = ['calendario', 'dashboard', 'meus-documentos', 'showroom', 'transferencias']

test('aux_adm com o CD como loja entra com lojaTipo cd, e o menu e a rota são os do CD (C15)', async () => {
  const u = await entrar(idDaPersona('aux_adm com o CD como loja'))
  assert.equal(u.lojaTipo, 'cd')
  assert.equal(u.lojaId, c.cdId)
  assert.deepEqual(await idDoMenu(u), MENU_DO_AUX_NO_CD)
  for (const href of ['/caixa', '/vendas']) assert.equal(navegacaoServidor.usuarioPodeAcessar(u, href), false, href)
})

test('vendedor com o CD como loja entra com lojaTipo cd e o menu do CD (C15)', async () => {
  const u = await entrar(idDaPersona('vendedor com o CD como loja'))
  assert.equal(u.lojaTipo, 'cd')
  assert.deepEqual(await idDoMenu(u), MENU_DO_VENDEDOR_NO_CD)
  assert.equal(navegacaoServidor.usuarioPodeAcessar(u, '/vendas'), false)
})

test('aux_adm de loja comum entra com lojaTipo loja e abre Caixa e Vendas (C19)', async () => {
  const u = await entrar(idDaPersona('aux_adm'))
  assert.equal(u.lojaTipo, 'loja')
  assert.equal(u.lojaId, c.lojaId)
  const menu = await idDoMenu(u)
  assert.ok(menu.includes('caixa') && menu.includes('vendas'))
  for (const href of ['/caixa', '/vendas']) assert.equal(navegacaoServidor.usuarioPodeAcessar(u, href), true, href)
})

test('admin_geral sem loja entra, com lojaTipo nulo, e vê o menu inteiro (C19)', async () => {
  const u = await entrar(idDaPersona('admin_geral'))
  assert.equal(u.lojaId, null)
  assert.equal(u.lojaTipo, null)
  assert.ok((await idDoMenu(u)).includes('vendas'))
})

test('com cargo da Conta e o CD como loja, o papel é o base do cargo e o menu é o do CD (C15)', async () => {
  const [cargo] = await execRows(sql`insert into cargos (conta_id, nome, papel_base) values (${c.contaId}, ${`Cargo CD631N ${randomUUID().slice(0, 8)}`}, 'aux_adm') returning id`) as { id: string }[]
  const [comCargo] = await execRows(sql`insert into usuarios (id, nome, email, papel, loja_id, grupos_acesso, conta_id, cargo_id)
    values (gen_random_uuid(), 'Com cargo', ${`comcargo-${randomUUID()}@teste.invalid`}, 'cargo', ${c.cdId}, '{}'::uuid[], ${c.contaId}, ${cargo.id})
    returning id`) as { id: string }[]
  const u = await entrar(comCargo.id)
  assert.equal(u.papel, 'aux_adm')
  assert.equal(u.papelReal, 'cargo')
  assert.equal(u.lojaTipo, 'cd')
  assert.deepEqual(await idDoMenu(u), MENU_DO_AUX_NO_CD)
})

test('admin_socio e admin_rede com o CD como loja entram com lojaTipo cd e seguem com o menu inteiro (C16)', async () => {
  const noCd = { ...c, lojaId: c.cdId! }
  const socio = await entrar(await semearUsuario(db, noCd, { papel: 'admin_socio', rotulo: 'socio-no-cd', comGrupo: true }))
  assert.equal(socio.lojaTipo, 'cd')
  // admin_rede chega à sessão como sócio (usuarioDaRede): a regra do CD olha o papel que governa, não o gravado.
  const rede = await entrar(await semearUsuario(db, noCd, { papel: 'admin_rede', rotulo: 'rede-no-cd', comGrupo: true }))
  assert.equal(rede.papel, 'admin_socio')
  assert.equal(rede.lojaTipo, 'cd')
  for (const u of [socio, rede]) {
    const menu = await idDoMenu(u)
    assert.ok(menu.includes('vendas') && menu.includes('caixa'), u.papelReal)
    assert.equal(navegacaoServidor.usuarioPodeAcessar(u, '/caixa'), true, u.papelReal)
  }
})

test('o usuário segue com as colunas de usuarios na raiz, mais lojaTipo, sem nada aninhado', async () => {
  const id = idDaPersona('aux_adm com o CD como loja')
  const u = await entrar(id)
  for (const coluna of Object.keys(getTableColumns(usuarios))) assert.ok(coluna in u, `falta a coluna ${coluna}`)
  assert.ok(!('usuarios' in u) && !('lojas' in u))
  assert.equal(u.id, id)
  assert.equal(u.papel, 'aux_adm')
  assert.equal(u.ativo, true)
  assert.deepEqual(u.gruposAcesso, [c.grupoId])
})
