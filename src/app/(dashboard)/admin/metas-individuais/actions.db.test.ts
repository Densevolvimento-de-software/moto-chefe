// Teste de banco: Postgres descartável. Action da opção de metas individuais (#441), chamada como o navegador
// faria: só admin_geral liga e desliga; papel comum de outra Conta recebe a mesma resposta; campo a mais no
// pedido não grava. Fronteira mockada: o cliente do Supabase (quem está logado) e next/cache.
import { after, before, mock, test } from 'node:test'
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

// Quem está logado: o id do usuário no token, ou null (sem login).
let logadoComo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })

type Actions = typeof import('./actions')
let actions: Actions
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  actions = await import('./actions')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const u = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

async function semear(prefixo: string): Promise<{ a: Base; b: Base }> {
  const a = await semearContaBase(db, { prefixo, nome: 'A', cnpj: cnpj() })
  const b = await semearContaBase(db, { prefixo, nome: 'B', cnpj: cnpj() })
  return { a, b }
}

const ligadoDoGrupo = async (grupoId: string) =>
  (await execRows(sql`select metas_individuais_ligadas as ligado from grupos where id = ${grupoId}`))[0].ligado
const logDoGrupo = (grupoId: string) =>
  execRows(sql`select 1 from log_acoes where tipo = 'opcao_grupo_alterada' and detalhe->>'grupoId' = ${grupoId}`)

// Papéis que não são admin_geral (o admin_rede é o caso que mais se confunde com o admin_geral).
const PAPEIS_SEM_PERMISSAO = ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor'] as const

test('papel que não é admin_geral recebe "Sem permissão", e o grupo não muda nem registra', async () => {
  const { a } = await semear('MIA1')
  for (const papel of PAPEIS_SEM_PERMISSAO) {
    logadoComo = await semearUsuario(db, a, { papel, rotulo: `sem-${papel}-${u()}` })
    assert.deepEqual(await actions.ligarDesligarMetasIndividuaisAction({ grupoId: a.grupoId, ligada: true }), { ok: false, erro: 'Sem permissão' }, papel)
  }
  assert.equal(await ligadoDoGrupo(a.grupoId), false)
  assert.equal((await logDoGrupo(a.grupoId)).length, 0)
})

// Conta de fora: papel comum da Conta B pede o grupo da Conta A, ou um id que não existe. A resposta é a mesma.
test('papel comum de outra Conta: o grupo da Conta A e um id inexistente recebem a mesma resposta', async () => {
  const { a, b } = await semear('MIA2')
  logadoComo = await semearUsuario(db, b, { papel: 'admin_rede', rotulo: `fora-${u()}` })
  const doOutro = await actions.ligarDesligarMetasIndividuaisAction({ grupoId: a.grupoId, ligada: true })
  const inexistente = await actions.ligarDesligarMetasIndividuaisAction({ grupoId: randomUUID(), ligada: true })
  assert.deepEqual(doOutro, inexistente)
  assert.equal(await ligadoDoGrupo(a.grupoId), false)
  assert.equal(await ligadoDoGrupo(b.grupoId), false)
})

test('sem login: a action redireciona para o login, e nada é gravado', async () => {
  const { a } = await semear('MIA3')
  logadoComo = null
  await assert.rejects(actions.ligarDesligarMetasIndividuaisAction({ grupoId: a.grupoId, ligada: true }), /NEXT_REDIRECT/)
  assert.equal(await ligadoDoGrupo(a.grupoId), false)
})

test('admin_geral liga e desliga o grupo, e cada mudança sai no log', async () => {
  const { a } = await semear('MIA4')
  const adminId = await semearUsuario(db, a, { papel: 'admin_geral', rotulo: `admin-${u()}`, semLoja: true })
  logadoComo = adminId
  assert.deepEqual(await actions.ligarDesligarMetasIndividuaisAction({ grupoId: a.grupoId, ligada: true }), { ok: true, dados: undefined })
  assert.equal(await ligadoDoGrupo(a.grupoId), true)
  assert.deepEqual(await actions.ligarDesligarMetasIndividuaisAction({ grupoId: a.grupoId, ligada: false }), { ok: true, dados: undefined })
  assert.equal(await ligadoDoGrupo(a.grupoId), false)
  const log = await execRows(sql`select usuario_id, grupo_id from log_acoes where tipo = 'opcao_grupo_alterada' and detalhe->>'grupoId' = ${a.grupoId}`)
  assert.deepEqual(log.map(l => [l.usuario_id, l.grupo_id]), [[adminId, a.grupoId], [adminId, a.grupoId]])
})

// Pedido forjado: grupo de outra Conta, Conta, nome, ativo e desativadaEm no pedido. Só a opção do grupo do pedido muda.
test('pedido forjado com campos a mais: só metas_individuais_ligadas do grupo pedido muda', async () => {
  const { a, b } = await semear('MIA5')
  logadoComo = await semearUsuario(db, a, { papel: 'admin_geral', rotulo: `admin-forjado-${u()}`, semLoja: true })
  const r = await actions.ligarDesligarMetasIndividuaisAction({
    grupoId: a.grupoId, ligada: true, contaId: b.contaId, nome: 'Trocado', ativo: false, desativadaEm: '2020-01-01T00:00:00Z',
  })
  assert.deepEqual(r, { ok: true, dados: undefined })
  assert.equal(await ligadoDoGrupo(a.grupoId), true)
  const [depois] = await execRows(sql`select nome, ativo, conta_id from grupos where id = ${a.grupoId}`)
  assert.equal(depois.ativo, true)
  assert.equal(depois.conta_id, a.contaId)
  assert.equal(await ligadoDoGrupo(b.grupoId), false)
})

test('id que não é uuid recebe a mesma frase de grupo inexistente', async () => {
  const { a } = await semear('MIA6')
  logadoComo = await semearUsuario(db, a, { papel: 'admin_geral', rotulo: `admin-ids-${u()}`, semLoja: true })
  assert.deepEqual(await actions.ligarDesligarMetasIndividuaisAction({ grupoId: 'abc', ligada: true }), { ok: false, erro: 'Grupo não encontrado' })
  assert.deepEqual(await actions.ligarDesligarMetasIndividuaisAction({ grupoId: randomUUID(), ligada: true }), { ok: false, erro: 'Grupo não encontrado' })
})
