// Teste de banco do helper que grava Liberação gradual nos testes: o que ele grava vale na hora para a leitura
// do mecanismo (a memória de 30 s não esconde a mudança), e ele recusa gravar sem a trava.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase } from '@/test/semear-conta'
import { CHAVE_DOS_TESTES, desligarLiberacao, desmarcarGrupoDaLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let liberada: typeof import('@/lib/liberacao-gradual')['liberadaParaGrupo']
let soltarTrava: (() => Promise<void>) | null = null
const PREFIXO = 'LIBSEM402'
const SOBRA = 'sobra_semear_liberacao'
type Base = Awaited<ReturnType<typeof semearContaBase>>
let contaA: Base
let contaB: Base

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ liberadaParaGrupo: liberada } = await import('@/lib/liberacao-gradual'))
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000402' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000403' }))
})

after(async () => {
  if (soltarTrava) await desligarLiberacao(db, CHAVE_DOS_TESTES, SOBRA)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds: [contaA.contaId, contaB.contaId], prefixo: PREFIXO }))
  await soltarTrava?.()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('sem a trava segura, recusa gravar e apagar e não deixa linha no banco', async () => {
  await assert.rejects(ligarLiberacao(db, SOBRA, 'todos'), /travarChaveDeTeste/)
  await assert.rejects(desligarLiberacao(db, SOBRA), /travarChaveDeTeste/)
  await assert.rejects(desmarcarGrupoDaLiberacao(db, SOBRA, contaA.grupoId), /travarChaveDeTeste/)
  assert.equal((await execRows(sql`select 1 from liberacoes_gradual where chave = ${SOBRA}`)).length, 0)
  soltarTrava = await travarChaveDeTeste()
})

test('o que liga ou desliga vale na hora, mesmo com a leitura anterior na memória', async () => {
  await desligarLiberacao(db, CHAVE_DOS_TESTES)
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaA.grupoId), false)

  await ligarLiberacao(db, CHAVE_DOS_TESTES, 'escolhidos', [contaA.grupoId])
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaA.grupoId), true)
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaB.grupoId), false)

  await ligarLiberacao(db, CHAVE_DOS_TESTES, 'todos')
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaB.grupoId), true)
  assert.deepEqual(await execRows(sql`select grupo_id from liberacoes_gradual_grupos where chave = ${CHAVE_DOS_TESTES}`), [], 'trocar o estado leva os grupos antigos')

  await desligarLiberacao(db, CHAVE_DOS_TESTES)
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaA.grupoId), false)
})

test('desmarcar um grupo tira só ele, e a leitura anterior na memória não o mantém marcado', async () => {
  await ligarLiberacao(db, CHAVE_DOS_TESTES, 'escolhidos', [contaA.grupoId, contaB.grupoId])
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaA.grupoId), true)

  await desmarcarGrupoDaLiberacao(db, CHAVE_DOS_TESTES, contaA.grupoId)
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaA.grupoId), false)
  assert.equal(await liberada(CHAVE_DOS_TESTES, contaB.grupoId), true)

  await desligarLiberacao(db, CHAVE_DOS_TESTES)
})

test('chave de sobra e "desde" antigo: grava como pedido e apagar leva os grupos junto', async () => {
  await ligarLiberacao(db, SOBRA, 'escolhidos', [contaA.grupoId], { desdeHaDias: 12 })
  const [linha] = await execRows(sql`select (now() - desde) >= interval '12 days' as antigo from liberacoes_gradual where chave = ${SOBRA}`)
  assert.equal(linha.antigo, true)
  assert.equal((await execRows(sql`select 1 from liberacoes_gradual_grupos where chave = ${SOBRA}`)).length, 1)

  await desligarLiberacao(db, SOBRA)
  assert.equal((await execRows(sql`select 1 from liberacoes_gradual where chave = ${SOBRA}`)).length, 0)
  assert.equal((await execRows(sql`select 1 from liberacoes_gradual_grupos where chave = ${SOBRA}`)).length, 0)
})
