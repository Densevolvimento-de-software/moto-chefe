// Teste de banco: regras de comissão do vendedor para o painel e forma do grupo no mês (#512). Conta A x Conta B:
// cada um vê só o que é seu, e a forma de um grupo não aparece para o outro.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let regrasMod: typeof import('@/lib/comissao-painel-banco')
let formaMod: typeof import('@/lib/comissao-forma-banco')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  regrasMod = await import('@/lib/comissao-painel-banco')
  formaMod = await import('@/lib/comissao-forma-banco')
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

const P = 'CP512'
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

async function semear(tx: Tx) {
  const a = await semearContaBase(tx, { prefixo: P, nome: 'A', cnpj: cnpj() })
  const b = await semearContaBase(tx, { prefixo: P, nome: 'B', cnpj: cnpj() })
  const adm = await semearUsuario(tx, a, { papel: 'admin_geral', rotulo: 'adm' })
  const vendA = await semearUsuario(tx, a, { papel: 'vendedor', rotulo: 'vendA' })
  const vendB = await semearUsuario(tx, b, { papel: 'vendedor', rotulo: 'vendB' })
  return { a, b, adm, vendA, vendB }
}

const regra = (tx: Tx, usuarioId: string, base: string, percentual: string, tipo = 'comissao') =>
  tx.execute(sql`insert into folha_regras_comissao (usuario_id, tipo, base, percentual)
    values (${usuarioId}, ${tipo}, ${base}, ${percentual})`)

const forma = (tx: Tx, grupoId: string, vigencia: string, valor: string, autorId: string) =>
  tx.execute(sql`insert into forma_comissao_grupo (grupo_id, vigencia_inicio, forma, criado_por)
    values (${grupoId}, ${vigencia}, ${valor}, ${autorId})`)

test('B1: o vendedor vê só as regras de comissão dele; regra de premiação e de outra Conta ficam de fora', async () => {
  await emTransacaoDesfeita(async tx => {
    const { vendA, vendB } = await semear(tx)
    await regra(tx, vendA, 'proprias_motos', '1.500')
    await regra(tx, vendA, 'proprias_motos', '9.000', 'premiacao')
    await regra(tx, vendB, 'proprias_motos', '7.000')

    const doA = await regrasMod.regrasDeComissaoDoUsuario(vendA, tx)
    assert.deepEqual(doA.map(r => [r.usuarioId, r.tipo, r.percentual]), [[vendA, 'comissao', '1.500']])
    const doB = await regrasMod.regrasDeComissaoDoUsuario(vendB, tx)
    assert.deepEqual(doB.map(r => [r.usuarioId, r.tipo, r.percentual]), [[vendB, 'comissao', '7.000']])
  })
})

test('B2: a forma do grupo no mês é a do próprio grupo; a forma de outra Conta não aparece, e vigência futura não vale', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, adm } = await semear(tx)
    await forma(tx, a.grupoId, '2026-12', 'forma_2', adm)

    assert.equal(await formaMod.formaDoGrupoNoMes(a.grupoId, '2026-12', tx), 'forma_2')
    assert.equal(await formaMod.formaDoGrupoNoMes(b.grupoId, '2026-12', tx), 'sem_forma')
    assert.equal(await formaMod.formaDoGrupoNoMes(a.grupoId, '2026-11', tx), 'sem_forma')
  })
})
