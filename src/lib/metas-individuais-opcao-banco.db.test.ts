// Teste de banco: Postgres descartável. Opção "metas individuais" do grupo (#441): nasce desligada, liga e desliga
// só o grupo do pedido, não grava nada quando o grupo não é ativo ou não existe, e cada mudança sai no log.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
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
let execRows: Db['execRows']
let mod: typeof import('@/lib/metas-individuais-opcao-banco')

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  mod = await import('@/lib/metas-individuais-opcao-banco')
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

const linhas = async <T>(tx: Tx, q: ReturnType<typeof sql>): Promise<T[]> =>
  ((await tx.execute(q)) as unknown as { rows: T[] }).rows

const P = 'MIO1'
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const ADMIN = randomUUID()

async function semear(tx: Tx) {
  const a = await semearContaBase(tx, { prefixo: P, nome: 'A', cnpj: cnpj() })
  const b = await semearContaBase(tx, { prefixo: P, nome: 'B', cnpj: cnpj() })
  return { a, b }
}

const ligadoDoGrupo = async (tx: Tx, grupoId: string) =>
  (await linhas<{ ligado: boolean }>(tx, sql`select metas_individuais_ligadas as ligado from grupos where id = ${grupoId}`))[0].ligado

// O log do grupo: as linhas de opcao_grupo_alterada do grupo. Ordenadas no teste, não no banco: duas linhas
// da mesma transação têm o mesmo criado_em, então a ordem do SQL não garante a ordem de chegada.
const logDoGrupo = async (tx: Tx, grupoId: string) => {
  const rows = await linhas<{ de: boolean; para: boolean }>(tx, sql`
    select (detalhe->>'de')::boolean as de, (detalhe->>'para')::boolean as para
    from log_acoes where tipo = 'opcao_grupo_alterada' and detalhe->>'grupoId' = ${grupoId}`)
  return rows.sort((x, y) => Number(x.de) - Number(y.de))
}

test('grupo inexistente lê como desligado', async () => {
  await emTransacaoDesfeita(async tx => {
    assert.equal(await mod.grupoTemMetasIndividuais(randomUUID(), tx), false)
  })
})

test('um grupo recém-criado nasce com a opção desligada', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a } = await semear(tx)
    assert.equal(await mod.grupoTemMetasIndividuais(a.grupoId, tx), false)
    assert.equal(await ligadoDoGrupo(tx, a.grupoId), false)
  })
})

test('ligar grava true no grupo e registra o log com de e para', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a } = await semear(tx)
    assert.deepEqual(await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx), { ok: true, dados: undefined })
    assert.equal(await mod.grupoTemMetasIndividuais(a.grupoId, tx), true)
    assert.deepEqual(await logDoGrupo(tx, a.grupoId), [{ de: false, para: true }])
  })
})

test('desligar volta a false e registra o log; o grupo ligado antes fica com o valor do pedido', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a } = await semear(tx)
    await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx)
    assert.deepEqual(await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: false }, tx), { ok: true, dados: undefined })
    assert.equal(await mod.grupoTemMetasIndividuais(a.grupoId, tx), false)
    assert.deepEqual(await logDoGrupo(tx, a.grupoId), [{ de: false, para: true }, { de: true, para: false }])
  })
})

test('o log leva o admin que gravou (usuario_id) e o grupo do pedido (grupo_id)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a } = await semear(tx)
    await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx)
    const quem = await linhas<{ usuario_id: string; grupo_id: string }>(tx, sql`
      select usuario_id, grupo_id from log_acoes where tipo = 'opcao_grupo_alterada' and detalhe->>'grupoId' = ${a.grupoId}`)
    assert.deepEqual(quem, [{ usuario_id: ADMIN, grupo_id: a.grupoId }])
  })
})

test('pedir o mesmo valor que já está gravado não grava nem registra de novo', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a } = await semear(tx)
    await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx)
    assert.deepEqual(await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx), { ok: true, dados: undefined })
    assert.equal((await logDoGrupo(tx, a.grupoId)).length, 1)
  })
})

test('grupo inexistente recebe "Grupo não encontrado" e nenhum grupo muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b } = await semear(tx)
    assert.deepEqual(
      await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: randomUUID(), ligada: true }, tx),
      { ok: false, erro: 'Grupo não encontrado' },
    )
    assert.equal(await ligadoDoGrupo(tx, a.grupoId), false)
    assert.equal(await ligadoDoGrupo(tx, b.grupoId), false)
  })
})

test('grupo de Conta desativada ou grupo inativo recebe a mesma frase e não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b } = await semear(tx)
    await tx.execute(sql`update grupos set ativo = false where id = ${a.grupoId}`)
    await tx.execute(sql`update contas set desativada_em = now() where id = ${b.contaId}`)
    assert.deepEqual(await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: b.grupoId, ligada: true }, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.equal(await ligadoDoGrupo(tx, a.grupoId), false)
    assert.equal(await ligadoDoGrupo(tx, b.grupoId), false)
  })
})

test('ligar o grupo A não liga o grupo B da outra Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b } = await semear(tx)
    await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx)
    assert.equal(await ligadoDoGrupo(tx, a.grupoId), true)
    assert.equal(await ligadoDoGrupo(tx, b.grupoId), false)
    assert.equal((await logDoGrupo(tx, b.grupoId)).length, 0)
  })
})

test('a lista traz só grupo ativo de Conta ativa, com o nome da Conta e a opção', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b } = await semear(tx)
    const c = await semearContaBase(tx, { prefixo: P, nome: 'C', cnpj: cnpj() })
    await mod.gravarOpcaoMetasIndividuais(ADMIN, { grupoId: a.grupoId, ligada: true }, tx)
    await tx.execute(sql`update grupos set ativo = false where id = ${b.grupoId}`)
    await tx.execute(sql`update contas set desativada_em = now() where id = ${c.contaId}`)
    const doTeste = (await mod.listarGruposComMetasIndividuais(tx)).filter(g => [a.grupoId, b.grupoId, c.grupoId].includes(g.id))
    const [grupoA] = await linhas<{ nome: string }>(tx, sql`select nome from grupos where id = ${a.grupoId}`)
    const [contaA] = await linhas<{ nome: string }>(tx, sql`select nome from contas where id = ${a.contaId}`)
    // Formato da listagem depois de juntar a forma (#511): o grupo sem forma vem com linhas vazias e o simulador ligado.
    assert.deepEqual(doTeste, [{ id: a.grupoId, nome: grupoA.nome, contaNome: contaA.nome, ligada: true, simuladorLigado: true, linhas: [] }])
  })
})

// Trava da gravação: ela não segura quem só referencia o grupo (a forma aponta para ele). Outra sessão grava
// a forma de outro mês enquanto a opção ainda está sendo gravada, sem esperar pela trava.
test('enquanto a opção do grupo é gravada, outra sessão grava a forma de outro mês do mesmo grupo sem esperar', async () => {
  const base = await semearContaBase(db, { prefixo: P, nome: 'L', cnpj: cnpj() })
  const admin = await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'trava' })
  const outra = new pg.Client({ connectionString: url })
  await outra.connect()
  try {
    await outra.query("set lock_timeout = '2s'")
    await db.transaction(async tx => {
      await mod.grupoParaGravar(tx, base.grupoId)
      await outra.query(
        "insert into forma_comissao_grupo (grupo_id, vigencia_inicio, forma, criado_por) values ($1, '2099-01', 'forma_1', $2)",
        [base.grupoId, admin],
      )
    })
    const gravadas = ((await db.execute(sql`select 1 from forma_comissao_grupo where grupo_id = ${base.grupoId}`)) as unknown as { rows: unknown[] }).rows
    assert.equal(gravadas.length, 1, 'a forma entrou')
  } finally {
    await outra.end()
    await db.execute(sql`delete from forma_comissao_grupo where grupo_id = ${base.grupoId}`)
    await db.execute(sql`delete from usuarios where id = ${admin}`)
    await db.execute(sql`delete from lojas where grupo_id = ${base.grupoId}`)
    await db.execute(sql`delete from grupos where id = ${base.grupoId}`)
    await db.execute(sql`delete from contas where id = ${base.contaId}`)
  }
})
