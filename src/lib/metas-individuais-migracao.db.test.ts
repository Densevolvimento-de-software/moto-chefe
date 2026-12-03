// Teste de banco: a tabela metas_individuais (#442). Uma meta por pessoa, grupo e mês: a mesma pessoa pode
// ter meta em grupos diferentes, inclusive de Contas diferentes; o banco recusa valor que não é positivo e
// grupo vazio, e não abre a tabela ao login comum nem ao anônimo.
import { after, before, test } from 'node:test'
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

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let execRows: Db['execRows']

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
// Tudo que o teste grava se desfaz no fim: nada fica no banco compartilhado do test:db.
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => { await corpo(tx); throw new Desfazer() })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}

// Código de erro do Postgres (23505 chave repetida, 23514 check, 23502 não nulo), mesmo quando o driver embrulha.
const codigoDo = (e: unknown): string | undefined => {
  const alvo = e as { code?: string; cause?: { code?: string } }
  return alvo.code ?? alvo.cause?.code
}
async function codigoDoErro(promessa: Promise<unknown>): Promise<string | undefined> {
  try {
    await promessa
  } catch (e) {
    return codigoDo(e)
  }
  return undefined
}

const P = 'MIG442'
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

async function semear(tx: Tx) {
  const a: Base = await semearContaBase(tx, { prefixo: P, nome: `A${randomUUID().slice(0, 6)}`, cnpj: cnpj() })
  const b: Base = await semearContaBase(tx, { prefixo: P, nome: `B${randomUUID().slice(0, 6)}`, cnpj: cnpj() })
  const autorA = await semearUsuario(tx, a, { papel: 'admin_socio', rotulo: `autor-${randomUUID().slice(0, 6)}` })
  const vendedorA = await semearUsuario(tx, a, { papel: 'vendedor', rotulo: `vend-${randomUUID().slice(0, 6)}` })
  return { a, b, autorA, vendedorA }
}

const gravar = (tx: Tx, grupoId: string, usuarioId: string, autorId: string, mes: number, valor: number) =>
  tx.execute(sql`insert into metas_individuais (grupo_id, usuario_id, ano, mes, valor_meta, atualizado_por)
    values (${grupoId}, ${usuarioId}, 2026, ${mes}, ${valor}, ${autorId})`)

test('uma meta por pessoa, grupo e mês: a segunda do mesmo grupo e mês é recusada pelo banco', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, autorA, vendedorA } = await semear(tx)
    await gravar(tx, a.grupoId, vendedorA, autorA, 12, 10000)
    const codigo = await codigoDoErro(gravar(tx, a.grupoId, vendedorA, autorA, 12, 20000))
    assert.equal(codigo, '23505')
  })
})

test('a mesma pessoa tem meta do mesmo mês em grupos diferentes, inclusive de Contas diferentes', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, autorA, vendedorA } = await semear(tx)
    await gravar(tx, a.grupoId, vendedorA, autorA, 12, 10000)
    await gravar(tx, b.grupoId, vendedorA, autorA, 12, 15000)
    const { rows } = await tx.execute(sql`select grupo_id from metas_individuais where usuario_id = ${vendedorA} and ano = 2026 and mes = 12`) as unknown as { rows: unknown[] }
    assert.equal(rows.length, 2)
  })
})

test('valor zero é recusado pelo banco: zero apaga a meta na ação, nunca grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, autorA, vendedorA } = await semear(tx)
    assert.equal(await codigoDoErro(gravar(tx, a.grupoId, vendedorA, autorA, 1, 0)), '23514')
  })
})

test('valor negativo é recusado pelo banco', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, autorA, vendedorA } = await semear(tx)
    assert.equal(await codigoDoErro(gravar(tx, a.grupoId, vendedorA, autorA, 2, -5)), '23514')
  })
})

test('grupo é obrigatório: linha sem grupo não entra', async () => {
  await emTransacaoDesfeita(async tx => {
    const { autorA, vendedorA } = await semear(tx)
    const codigo = await codigoDoErro(tx.execute(sql`insert into metas_individuais (grupo_id, usuario_id, ano, mes, valor_meta, atualizado_por)
      values (null, ${vendedorA}, 2026, 3, 100, ${autorA})`))
    assert.equal(codigo, '23502')
  })
})

test('RLS ligado e nenhuma policy: a tabela não abre ao login comum nem ao anônimo', async () => {
  const [tabela] = await execRows(sql`select relrowsecurity as rls from pg_class where relname = 'metas_individuais'`)
  assert.equal((tabela as { rls: boolean }).rls, true)
  const [policies] = await execRows(sql`select count(*)::int as n from pg_policies where tablename = 'metas_individuais'`)
  assert.equal((policies as { n: number }).n, 0)
  const [acesso] = await execRows(sql`select
    has_table_privilege('authenticated', 'metas_individuais', 'SELECT,INSERT,UPDATE,DELETE') as login,
    has_table_privilege('anon', 'metas_individuais', 'SELECT,INSERT,UPDATE,DELETE') as anonimo`)
  assert.deepEqual(acesso, { login: false, anonimo: false })
})
