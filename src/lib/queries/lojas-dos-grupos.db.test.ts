// Teste de banco: roda contra o Postgres descartável do CI (job `teste de banco` do ci.yml).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let lojasDosGrupos: typeof import('@/lib/queries/lojas-dos-grupos')['lojasDosGrupos']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ lojasDosGrupos } = await import('@/lib/queries/lojas-dos-grupos'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
const linha = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: Record<string, string>[] }).rows[0]

// Duas Contas: a A com dois grupos (uma loja ativa e uma desativada no A1), a B com um grupo e uma loja.
async function montarDuasContas(tx: Tx) {
  const contaA = await linha(tx, sql`insert into contas (nome) values ('Conta A 470') returning id`)
  const contaB = await linha(tx, sql`insert into contas (nome) values ('Conta B 470') returning id`)
  const grupo = (contaId: string, nome: string, cnpj: string) =>
    linha(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${nome}, ${cnpj}, ${contaId}) returning id`)
  const a1 = await grupo(contaA.id, 'A1', '00000000000191')
  const a2 = await grupo(contaA.id, 'A2', '00000000000272')
  const b = await grupo(contaB.id, 'B', '00000000000353')
  const loja = (nome: string, grupoId: string, ativa: boolean) =>
    tx.execute(sql`insert into lojas (nome, endereco, cidade, grupo_id, ativa) values (${nome}, 'Rua', 'X', ${grupoId}, ${ativa})`)
  await loja('Loja A2', a2.id, true)
  await loja('Loja A1', a1.id, true)
  await loja('Loja A1 desativada', a1.id, false)
  await loja('Loja B', b.id, true)
  return { contaA, contaB, a1, a2, b }
}

test('lista só as lojas ativas dos grupos pedidos, ordenadas por grupo e loja', async () => {
  await assert.rejects(db.transaction(async tx => {
    const { a1, a2, b } = await montarDuasContas(tx)

    const nomes = async (ids: string[]) => (await lojasDosGrupos(ids, {}, tx)).map(l => l.nome)
    assert.deepEqual(await nomes([a1.id, a2.id]), ['Loja A1', 'Loja A2'], 'grupo A1 antes do A2; loja desativada fora')
    assert.deepEqual(await nomes([a1.id]), ['Loja A1'], 'grupo da Conta B não entra quando não foi pedido')
    assert.deepEqual(await nomes([b.id]), ['Loja B'])
    throw new Desfazer()
  }), Desfazer)
})

test('lista vazia de grupos devolve lista vazia', async () => {
  assert.deepEqual(await lojasDosGrupos([]), [])
})

test('com contaId, grupo de outra Conta não traz loja, mesmo com o id pedido', async () => {
  await assert.rejects(db.transaction(async tx => {
    const { contaA, contaB, a1, b } = await montarDuasContas(tx)
    const nomes = async (ids: string[], opts: { contaId?: string } = {}) => (await lojasDosGrupos(ids, opts, tx)).map(l => l.nome)
    assert.deepEqual(await nomes([b.id], { contaId: contaA.id }), [], 'grupo da Conta B pedido com a Conta A não traz loja')
    assert.deepEqual(await nomes([b.id], { contaId: contaB.id }), ['Loja B'], 'o mesmo grupo com a própria Conta traz a loja')
    assert.deepEqual(await nomes([a1.id], { contaId: contaA.id }), ['Loja A1'], 'grupo da Conta A com a Conta A traz a loja ativa')
    throw new Desfazer()
  }), Desfazer)
})
