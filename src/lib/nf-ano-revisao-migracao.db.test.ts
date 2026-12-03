// Teste de banco da cópia da coluna regras_fiscais_saida.nf_ano_revisao para a Liberação gradual (#497, pai #490).
// Roda o SQL da migração 0221 no Postgres descartável, dentro de transação desfeita, e prova o que ficou marcado
// para cada grupo: a cópia da Conta B não liga grupo da Conta A, e rodar de novo não duplica nem muda o que a tela mexeu.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearGrupo } from '@/test/semear-conta'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import type { EstadoLiberacao } from '@/lib/liberacao-gradual-lista'
import type { LinhaLiberacao } from '@/lib/liberacao-gradual-regra'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const CHAVE = 'nf_ano_revisao'
const MIGRACAO = readFileSync(join(process.cwd(), 'src/lib/db/migrations/0221_nf_ano_revisao_liberacao.sql'), 'utf8')
const PREFIXO = 'MIGNF'

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let liberadaNoGrupo: typeof import('@/lib/liberacao-gradual-regra')['liberadaNoGrupo']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ liberadaNoGrupo } = await import('@/lib/liberacao-gradual-regra'))
  // Grava em liberacoes_gradual: segura a trava para os outros arquivos do test:db não verem a linha no meio.
  soltarTrava = await travarChaveDeTeste()
})
after(async () => {
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
// Tudo que o teste grava se desfaz no fim: nada fica no banco compartilhado do test:db.
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => { await corpo(tx); throw new Desfazer() })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}

const rowsDe = async <T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T[]> =>
  ((await tx.execute(query)) as unknown as { rows: T[] }).rows
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const nome = () => randomUUID().slice(0, 8)

async function regra(tx: Tx, grupoId: string, nfAnoRevisao: boolean) {
  await tx.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, nf_ano_revisao)
    values (${grupoId}, 'Venda', '5102', '00', '6102', '00', '49', '49', ${nfAnoRevisao})`)
}

/** Conta A com dois grupos (um com a coluna ligada, outro desligado) e Conta B com a coluna ligada. */
async function cenario(tx: Tx) {
  const contaA = await semearContaBase(tx, { prefixo: PREFIXO, nome: nome(), cnpj: cnpj() })
  const aSemColuna = await semearGrupo(tx, contaA.contaId, { prefixo: PREFIXO, nome: nome(), cnpj: cnpj() })
  const contaB = await semearContaBase(tx, { prefixo: PREFIXO, nome: nome(), cnpj: cnpj() })
  const g = { a: contaA.grupoId, aSemColuna: aSemColuna.grupoId, b: contaB.grupoId }
  await regra(tx, g.a, true)
  await regra(tx, g.aSemColuna, false)
  await regra(tx, g.b, true)
  return g
}

const apagarChave = (tx: Tx) => tx.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE}`)
const rodarMigracao = (tx: Tx) => tx.execute(sql.raw(MIGRACAO))

async function estadoDaChave(tx: Tx): Promise<string | undefined> {
  const [linha] = await rowsDe<{ estado: string }>(tx, sql`select estado from liberacoes_gradual where chave = ${CHAVE}`)
  return linha?.estado
}
async function gruposDaChave(tx: Tx): Promise<string[]> {
  return (await rowsDe<{ grupo_id: string }>(tx, sql`select grupo_id from liberacoes_gradual_grupos where chave = ${CHAVE}`))
    .map(l => l.grupo_id)
}
/** A decisão é a da Liberação gradual (pura), sobre o que está gravado na transação. */
async function liberada(tx: Tx, grupoId: string): Promise<boolean> {
  const estado = await estadoDaChave(tx)
  if (!estado) return false
  const linha: LinhaLiberacao = { estado: estado as EstadoLiberacao, gruposEscolhidos: await gruposDaChave(tx) }
  return liberadaNoGrupo(linha, grupoId)
}

test('grupo com a coluna ligada entra como escolhido, e a chave fica ligada para ele', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await rodarMigracao(tx)
    assert.equal(await estadoDaChave(tx), 'escolhidos')
    assert.equal(await liberada(tx, g.a), true)
  })
})

test('grupo com a coluna desligada fica de fora, mesmo com outro grupo da mesma Conta ligado', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await rodarMigracao(tx)
    assert.equal(await liberada(tx, g.aSemColuna), false)
  })
})

test('a cópia da Conta B não liga grupo da Conta A: o grupo da B entra, o da A (sem coluna) não', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await rodarMigracao(tx)
    assert.equal(await liberada(tx, g.b), true)
    assert.equal(await liberada(tx, g.aSemColuna), false)
  })
})

test('sem nenhum grupo do teste com a coluna ligada, a cópia não marca nenhum deles', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await tx.execute(sql`update regras_fiscais_saida set nf_ano_revisao = false where grupo_id in (${g.a}, ${g.b})`)
    await rodarMigracao(tx)
    assert.equal(await liberada(tx, g.a), false)
    assert.equal(await liberada(tx, g.b), false)
    assert.equal((await gruposDaChave(tx)).includes(g.a), false)
    assert.equal((await gruposDaChave(tx)).includes(g.b), false)
  })
})

test('rodar a cópia duas vezes não duplica o grupo e mantém o estado', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await rodarMigracao(tx)
    await rodarMigracao(tx)
    assert.equal(await estadoDaChave(tx), 'escolhidos')
    assert.equal((await gruposDaChave(tx)).filter(id => id === g.a).length, 1)
    assert.equal((await gruposDaChave(tx)).filter(id => id === g.b).length, 1)
  })
})

test('estado que a tela já mexeu não é sobrescrito pela cópia', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await tx.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, 'desligada')`)
    await rodarMigracao(tx)
    assert.equal(await estadoDaChave(tx), 'desligada')
    assert.deepEqual(await gruposDaChave(tx), [])
    assert.equal(await liberada(tx, g.a), false)
  })
})

test('rodar de novo depois que a tela desmarcou um grupo não o marca outra vez', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    const g = await cenario(tx)
    await rodarMigracao(tx)
    await tx.execute(sql`delete from liberacoes_gradual_grupos where chave = ${CHAVE} and grupo_id = ${g.a}`)
    await rodarMigracao(tx)
    assert.equal((await gruposDaChave(tx)).includes(g.a), false)
    assert.equal(await liberada(tx, g.a), false)
  })
})

test('sem nenhuma coluna ligada, a cópia não cria a linha: a chave segue sem registro (desligada)', async () => {
  await emTransacaoDesfeita(async tx => {
    await apagarChave(tx)
    await cenario(tx)
    // Temporária vazia com o mesmo nome: a migração não põe schema, então lê esta e não a real (que tem coluna ligada).
    await tx.execute(sql`create temp table regras_fiscais_saida (like regras_fiscais_saida including defaults) on commit drop`)
    const [{ persistencia }] = await rowsDe<{ persistencia: string }>(tx,
      sql`select relpersistence as persistencia from pg_class where oid = 'regras_fiscais_saida'::regclass`)
    assert.equal(persistencia, 't')
    await rodarMigracao(tx)
    assert.equal(await estadoDaChave(tx), undefined)
    assert.deepEqual(await gruposDaChave(tx), [])
  })
})
