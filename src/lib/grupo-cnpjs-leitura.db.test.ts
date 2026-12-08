// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local -- --manter`, depois `DATABASE_URL=<url> TEST_DATABASE_URL=<url> npm run test:db`.
// Leituras de CNPJ do grupo por Conta (#626, ADR-0026): a Conta B nunca acha o que é da Conta A.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearGrupo } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/grupo')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/grupo')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'GL626'
const CNPJ_A = '11.111.111/0001-11'
const DIGITOS_A = '11111111000111'
const DIGITOS_B = '22222222000122'
const DIGITOS_C = '33333333000133'

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

test('busca por 14 números acha o grupo da própria Conta, com ou sem pontuação', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Acha', cnpj: CNPJ_A })
  const digitos = await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_A, tx)
  const mascarado = await mod.grupoDoCnpjNaConta(base.contaId, CNPJ_A, tx)
  assert.equal(digitos?.grupoId, base.grupoId)
  assert.equal(mascarado?.grupoId, base.grupoId)
}))

test('Conta B não acha o CNPJ do grupo da Conta A; CNPJ que ninguém tem também devolve nada', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Alheia', cnpj: CNPJ_A })
  const outra = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Outra', cnpj: DIGITOS_C })
  // Controle positivo: sem ele, devolver nada sempre passaria por isolamento.
  assert.equal((await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_A, tx))?.grupoId, base.grupoId)
  assert.equal(await mod.grupoDoCnpjNaConta(outra.contaId, DIGITOS_A, tx), null)
  assert.equal(await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_B, tx), null)
}))

test('busca com 13 números não acha nada, mesmo que exista um CNPJ parecido', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Treze', cnpj: CNPJ_A })
  assert.equal((await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_A, tx))?.grupoId, base.grupoId)
  assert.equal(await mod.grupoDoCnpjNaConta(base.contaId, '1111111100011', tx), null)
}))

test('dois grupos ativos da mesma Conta com o mesmo CNPJ: ambíguo, devolve nada', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Ambiguo', cnpj: CNPJ_A })
  assert.equal((await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_A, tx))?.grupoId, base.grupoId)
  await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Ambiguo2', cnpj: CNPJ_A })
  assert.equal(await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_A, tx), null)
}))

test('grupo inativo não entra na busca: com um inativo e um ativo com o mesmo CNPJ, acha o ativo', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Inativo', cnpj: CNPJ_A })
  const inativo = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Inativo2', cnpj: CNPJ_A })
  await tx.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  assert.equal((await mod.grupoDoCnpjNaConta(base.contaId, DIGITOS_A, tx))?.grupoId, base.grupoId)
}))

test('cnpjDaLoja: a loja da Conta devolve o CNPJ e o tipo; loja de outra Conta ou inexistente devolve nada', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Loja', cnpj: CNPJ_A })
  const outra = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'LojaOutra', cnpj: DIGITOS_C })
  assert.deepEqual(await mod.cnpjDaLoja(base.contaId, base.lojaId, tx), { cnpj: DIGITOS_A, tipo: 'loja' })
  assert.equal(await mod.cnpjDaLoja(outra.contaId, base.lojaId, tx), null)
  assert.equal(await mod.cnpjDaLoja(base.contaId, randomUUID(), tx), null)
}))

test('cnpjDaLoja: CD (sem CNPJ) devolve tipo cd e CNPJ nulo', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Cd', cnpj: CNPJ_A })
  const cdId = await idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values ('CD', 'C', 'R', ${base.grupoId}, 'cd') returning id`)
  assert.deepEqual(await mod.cnpjDaLoja(base.contaId, cdId, tx), { cnpj: null, tipo: 'cd' })
}))

test('Conta B não lê o CD da Conta A: cnpjDaLoja devolve nada, igual a uma loja inexistente', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'CdAlheio', cnpj: CNPJ_A })
  const outra = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'CdOutra', cnpj: DIGITOS_C })
  const cdId = await idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values ('CD', 'C', 'R', ${base.grupoId}, 'cd') returning id`)
  // Controle positivo: a própria Conta lê o CD; sem ele, o nulo da Conta B passaria por isolamento.
  assert.deepEqual(await mod.cnpjDaLoja(base.contaId, cdId, tx), { cnpj: null, tipo: 'cd' })
  assert.equal(await mod.cnpjDaLoja(outra.contaId, cdId, tx), null)
  assert.equal(await mod.cnpjDaLoja(outra.contaId, randomUUID(), tx), null)
}))

test('cnpjsDoGrupo: lista o CNPJ do grupo da Conta; grupo de outra Conta e grupo inexistente devolvem lista vazia', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Lista', cnpj: CNPJ_A })
  const outra = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'ListaOutra', cnpj: DIGITOS_C })
  const doGrupo = await mod.cnpjsDoGrupo(base.contaId, base.grupoId, tx)
  assert.deepEqual(doGrupo.map(c => ({ cnpj: c.cnpj, ativo: c.ativo })), [{ cnpj: DIGITOS_A, ativo: true }])
  assert.deepEqual(await mod.cnpjsDoGrupo(outra.contaId, base.grupoId, tx), [])
  assert.deepEqual(await mod.cnpjsDoGrupo(base.contaId, randomUUID(), tx), [])
}))

// Só leitura: a chave não tem linha em liberacoes_gradual, e um grupo sem linha vê a chave desligada.
test('a Liberação gradual grupo_varios_cnpjs está na lista e um grupo sem linha a vê desligada', async () => {
  const { LIBERACOES_GRADUAIS } = await import('@/lib/liberacao-gradual-lista')
  const { liberadaParaGrupo } = await import('@/lib/liberacao-gradual')
  assert.ok(LIBERACOES_GRADUAIS.some(l => l.chave === 'grupo_varios_cnpjs'))
  assert.equal(await liberadaParaGrupo('grupo_varios_cnpjs', randomUUID()), false)
})
