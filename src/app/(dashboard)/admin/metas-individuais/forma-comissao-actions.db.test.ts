// Teste de banco: as actions da forma da comissão e do simulador (#511), chamadas como o navegador faria. Só o
// admin_geral grava (papel principal). Pedido forjado, com campos a mais ou grupo de outra Conta, não grava nada além
// do que o servidor decide. Fronteira mockada: quem está logado (cliente do Supabase), o cookie e next/cache.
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
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
} })

type Actions = typeof import('./actions')
let actions: Actions
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./actions')
})
afterEach(() => { logadoComo = null })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const PAPEIS_DE_ROTINA = ['aux_adm', 'admin_socio', 'admin_rede', 'vendedor', 'mecanico'] as const
const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

// Mês seguinte ao de hoje em Brasília, calculado aqui de outro jeito (dia 1 e setUTCMonth), para não repetir o código.
function mesSeguinteDeBrasilia(): string {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  const dia1 = new Date(`${hoje.slice(0, 7)}-01T12:00:00Z`)
  dia1.setUTCMonth(dia1.getUTCMonth() + 1)
  return dia1.toISOString().slice(0, 7)
}

async function semearPar() {
  const a = await semearContaBase(db, { prefixo: 'FC511', nome: sufixo(), cnpj: cnpj() })
  const b = await semearContaBase(db, { prefixo: 'FC511', nome: sufixo(), cnpj: cnpj() })
  const adm = await semearUsuario(db, a, { papel: 'admin_geral', rotulo: `adm-${sufixo()}`, comConta: true })
  const porPapel: Record<string, string> = {}
  for (const papel of PAPEIS_DE_ROTINA) {
    porPapel[papel] = await semearUsuario(db, a, { papel, rotulo: `${papel}-${sufixo()}`, comConta: true })
  }
  const auxAdmDeB = await semearUsuario(db, b, { papel: 'aux_adm', rotulo: `auxb-${sufixo()}`, comConta: true })
  return { a: a as Base, b: b as Base, adm, porPapel, auxAdmDeB }
}

const formasDoGrupo = (grupoId: string) => execRows(sql`
  select vigencia_inicio, forma, criado_por from forma_comissao_grupo where grupo_id = ${grupoId} order by vigencia_inicio`)

const simuladorDoGrupo = async (grupoId: string) =>
  (await execRows(sql`select simulador_comissao_ligado as ligado from grupos where id = ${grupoId}`))[0] as { ligado: boolean }

test('admin_geral troca a forma: o servidor põe o mês seguinte e o autor; campos a mais não entram', async () => {
  const { a, adm } = await semearPar()
  logadoComo = adm
  const r = await actions.trocarFormaComissaoAction({
    grupoId: a.grupoId, forma: 'forma_1', vigenciaInicio: '2000-01', criadoPor: randomUUID(), criado_em: '1999-01-01',
  })
  assert.deepEqual(r, { ok: true, dados: undefined })
  assert.deepEqual(await formasDoGrupo(a.grupoId), [{ vigencia_inicio: mesSeguinteDeBrasilia(), forma: 'forma_1', criado_por: adm }])
})

test('papéis de rotina são recusados com pedido forjado e nada grava, na forma nem no simulador', async () => {
  const { a, porPapel } = await semearPar()
  for (const papel of PAPEIS_DE_ROTINA) {
    logadoComo = porPapel[papel]
    assert.deepEqual(await actions.trocarFormaComissaoAction({ grupoId: a.grupoId, forma: 'forma_2' }), { ok: false, erro: 'Sem permissão' }, papel)
    assert.deepEqual(await actions.ligarDesligarSimuladorComissaoAction({ grupoId: a.grupoId, ligada: false }), { ok: false, erro: 'Sem permissão' }, papel)
  }
  assert.deepEqual(await formasDoGrupo(a.grupoId), [])
  assert.deepEqual(await simuladorDoGrupo(a.grupoId), { ligado: true })
})

test('aux_adm de outra Conta não mexe no grupo da Conta A: a recusa é a de papel, igual para qualquer grupo', async () => {
  const { a, auxAdmDeB } = await semearPar()
  logadoComo = auxAdmDeB
  assert.deepEqual(await actions.trocarFormaComissaoAction({ grupoId: a.grupoId, forma: 'forma_1' }), { ok: false, erro: 'Sem permissão' })
  assert.deepEqual(await actions.ligarDesligarSimuladorComissaoAction({ grupoId: a.grupoId, ligada: false }), { ok: false, erro: 'Sem permissão' })
  assert.deepEqual(await formasDoGrupo(a.grupoId), [])
  assert.deepEqual(await simuladorDoGrupo(a.grupoId), { ligado: true })
})

test('grupo inexistente, id inválido e pedido fora da lista recebem a frase certa e nada grava', async () => {
  const { a, adm } = await semearPar()
  logadoComo = adm
  assert.deepEqual(await actions.trocarFormaComissaoAction({ grupoId: randomUUID(), forma: 'forma_1' }), { ok: false, erro: 'Grupo não encontrado' })
  assert.deepEqual(await actions.trocarFormaComissaoAction({ grupoId: 'nao-e-uuid', forma: 'forma_1' }), { ok: false, erro: 'Grupo não encontrado' })
  assert.deepEqual(await actions.trocarFormaComissaoAction({ grupoId: a.grupoId, forma: 'forma_3' }), { ok: false, erro: 'Pedido inválido' })
  assert.deepEqual(await actions.ligarDesligarSimuladorComissaoAction({ grupoId: a.grupoId, ligada: 'sim' }), { ok: false, erro: 'Pedido inválido' })
  assert.deepEqual(await formasDoGrupo(a.grupoId), [])
  assert.deepEqual(await simuladorDoGrupo(a.grupoId), { ligado: true })
})

test('admin_geral desliga o simulador de grupo de outra Conta; o servidor grava só o valor do pedido', async () => {
  const { b, adm } = await semearPar()
  logadoComo = adm
  assert.deepEqual(await actions.ligarDesligarSimuladorComissaoAction({ grupoId: b.grupoId, ligada: false, contaId: randomUUID() }), { ok: true, dados: undefined })
  assert.deepEqual(await simuladorDoGrupo(b.grupoId), { ligado: false })
})
