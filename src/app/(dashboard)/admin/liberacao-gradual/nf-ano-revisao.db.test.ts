// Teste de banco: a chave nf_ano_revisao (#497, pai #490) na tela Liberação gradual. A função aparece com o nome, o
// admin_geral liga e desliga um grupo, e cada mudança fica no log com a chave e quem marcou. Pedido de papel sem
// permissão e de grupo inexistente já são cobertos pelo arquivo de actions, que vale para toda chave.
// Fronteira mockada: o cliente do Supabase (quem está logado) e next/cache, como no arquivo de actions.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearUsuario } from '@/test/semear-conta'
import { desligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// Quem está logado: o id do usuário no token, ou null (sem login).
let logadoComo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })

type Db = typeof import('@/lib/db')
let actions: typeof import('./actions')
let leitura: typeof import('@/lib/liberacao-gradual-leitura')
let db: Db['db']
let execRows: Db['execRows']
let soltarTrava: () => Promise<void>

const CHAVE = 'nf_ano_revisao'
const NOME = 'NF de moto: revisão e ano na observação'
const PREFIXO = 'NFREV'
const u = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
type Base = Awaited<ReturnType<typeof semearContaBase>>
let conta: Base
const contasSemeadas: string[] = []

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  leitura = await import('@/lib/liberacao-gradual-leitura')
  actions = await import('./actions')
  conta = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: u(), cnpj: cnpj() }))
  contasSemeadas.push(conta.contaId)
})

beforeEach(async () => {
  await desligarLiberacao(db, CHAVE)
})

after(async () => {
  await desligarLiberacao(db, CHAVE)
  await apagarContasSemeadas(db, { contaIds: contasSemeadas, prefixo: PREFIXO })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const admin = async () => {
  const id = await semearUsuario(db, conta, { papel: 'admin_geral', rotulo: `admin-${u()}`, semLoja: true })
  logadoComo = id
  return id
}
const linhaDe = async () => (await execRows(sql`select estado from liberacoes_gradual where chave = ${CHAVE}`))[0]
const gruposMarcados = async () =>
  (await execRows(sql`select grupo_id from liberacoes_gradual_grupos where chave = ${CHAVE}`)).map(l => String(l.grupo_id))
const logsDe = (usuarioId: string) =>
  execRows(sql`select tipo, detalhe from log_acoes where usuario_id = ${usuarioId} and tipo = 'liberacao_alterada' order by criado_em`)

test('a tela lista a função nf_ano_revisao com o nome em português, desligada enquanto não há linha', async () => {
  const { funcoes } = await leitura.lerTelaDaLiberacao()
  const funcao = funcoes.find(f => f.chave === CHAVE)
  assert.equal(funcao?.nome, NOME)
  assert.equal(funcao?.estado, 'desligada')
})

test('admin_geral liga um grupo pela tela: o grupo fica marcado e o log leva a chave, o grupo e quem marcou', async () => {
  const id = await admin()
  const r = await actions.alternarGrupoAction({ chave: CHAVE, grupoId: conta.grupoId, ligado: true })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(await gruposMarcados(), [conta.grupoId])
  const [log] = await logsDe(id)
  assert.equal(log?.tipo, 'liberacao_alterada')
  assert.equal(log?.detalhe.chave, CHAVE)
  assert.equal(log?.detalhe.grupoId, conta.grupoId)
  assert.equal(log?.detalhe.para, true)
})

test('admin_geral desliga o grupo marcado: sai da lista e o log registra a desmarcação', async () => {
  const id = await admin()
  await actions.alternarGrupoAction({ chave: CHAVE, grupoId: conta.grupoId, ligado: true })
  const r = await actions.alternarGrupoAction({ chave: CHAVE, grupoId: conta.grupoId, ligado: false })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.deepEqual(await gruposMarcados(), [])
  const logs = await logsDe(id)
  assert.equal(logs.length, 2)
  assert.equal(logs[1]?.detalhe.para, false)
})

test('admin_geral põe a função em "todos" e depois em "desligada": a linha segue o pedido e não sobra grupo marcado', async () => {
  await admin()
  await actions.alternarGrupoAction({ chave: CHAVE, grupoId: conta.grupoId, ligado: true })
  const todos = await actions.mudarEstadoAction({ chave: CHAVE, estado: 'todos' })
  assert.equal(todos.ok, true, JSON.stringify(todos))
  assert.equal((await linhaDe())?.estado, 'todos')
  const desligada = await actions.mudarEstadoAction({ chave: CHAVE, estado: 'desligada' })
  assert.equal(desligada.ok, true, JSON.stringify(desligada))
  assert.equal((await linhaDe())?.estado, 'desligada')
  assert.deepEqual(await gruposMarcados(), [])
})
