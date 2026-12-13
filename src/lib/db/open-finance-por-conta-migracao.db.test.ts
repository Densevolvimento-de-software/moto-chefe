// Teste de banco (#634, PR2a): as tabelas do Open Finance por conta (0249 e 0250) recusam o que a FK composta,
// as travas entre grupos e os CHECKs devem recusar, e aceitam o que devem aceitar. Cada caso desfaz o que gravou.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, recusado, semearContaBase, semearGrupo, type Base, type Executor } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const P = 'OFPC634'

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db

before(async () => { ({ db } = await import('@/lib/db')) })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await corpo(tx); throw new Desfazer() }), Desfazer)
}

const linhas = async <T>(tx: Pick<Tx, 'execute'>, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: T[] }).rows

const mcpai = () => `${P}-${randomUUID()}`

type Linha = {
  conta: string
  grupo: string
  mcpai: string
  tipo?: string
  titular?: string | null
  despesa?: boolean
  despesaDesde?: string | null
  pix?: boolean
  taxa?: string
  legado?: boolean
}

const inserir = (tx: Executor, l: Linha) => tx.execute(sql`insert into open_finance_contas
  (conta_id, grupo_id, conta_mcpai, banco, tipo, titular_documento, vista_em, despesa, despesa_desde, pix, pix_custo_taxa, legado_dois_grupos)
  values (${l.conta}, ${l.grupo}, ${l.mcpai}, 'Banco de teste', ${l.tipo ?? 'corrente'}, ${l.titular ?? null}, now(),
    ${l.despesa ?? false}, ${l.despesaDesde ?? null}, ${l.pix ?? false}, ${l.taxa ?? '0'}, ${l.legado ?? false})`)

async function quantas(tx: Tx, conta: string): Promise<number> {
  const [r] = await linhas<{ n: number }>(tx, sql`select count(*)::int as n from open_finance_contas where conta_id = ${conta}`)
  return r.n
}

// Conta A com dois grupos (a e a2), Conta B com um. O CNPJ de cada grupo é único no banco.
async function cenario(tx: Tx) {
  const a: Base = await semearContaBase(tx, { prefixo: P, nome: 'Conta A', cnpj: cnpjDeTeste() })
  const a2 = await semearGrupo(tx, a.contaId, { prefixo: P, nome: 'Conta A grupo 2', cnpj: cnpjDeTeste() })
  const b: Base = await semearContaBase(tx, { prefixo: P, nome: 'Conta B', cnpj: cnpjDeTeste() })
  return { a, a2: a2.grupoId, b }
}

test('a linha com grupo de outra Conta é recusada pela FK composta; com o grupo da própria Conta, é gravada', () =>
  emTransacaoDesfeita(async tx => {
    const { a, b } = await cenario(tx)
    await recusado(tx, sp => inserir(sp, { conta: a.contaId, grupo: b.grupoId, mcpai: mcpai() }),
      { codigo: '23503', constraint: 'open_finance_contas_grupo_conta_fkey' })
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: mcpai() })
    assert.equal(await quantas(tx, a.contaId), 1)
  }))

test('a mesma conta do mcp.ai com PIX em dois grupos é recusada; com Despesas em dois grupos, também', () =>
  emTransacaoDesfeita(async tx => {
    const { a, a2 } = await cenario(tx)
    const pix = mcpai()
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: pix, pix: true })
    await recusado(tx, sp => inserir(sp, { conta: a.contaId, grupo: a2, mcpai: pix, pix: true }),
      { codigo: '23505', constraint: 'open_finance_contas_conta_mcpai_pix_key' })
    const despesa = mcpai()
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: despesa, despesa: true, despesaDesde: '2026-01-01' })
    await recusado(tx, sp => inserir(sp, { conta: a.contaId, grupo: a2, mcpai: despesa, despesa: true, despesaDesde: '2026-01-01' }),
      { codigo: '23505', constraint: 'open_finance_contas_conta_mcpai_despesa_key' })
  }))

test('a mesma conta do mcp.ai com PIX num grupo e Despesas no outro é gravada nos dois (cada trava vale por si)', () =>
  emTransacaoDesfeita(async tx => {
    const { a, a2 } = await cenario(tx)
    const id = mcpai()
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: id, pix: true })
    await inserir(tx, { conta: a.contaId, grupo: a2, mcpai: id, despesa: true, despesaDesde: '2026-01-01' })
    assert.equal(await quantas(tx, a.contaId), 2)
  }))

test('a mesma conta do mcp.ai com PIX em grupos de Contas diferentes é recusada', () =>
  emTransacaoDesfeita(async tx => {
    const { a, b } = await cenario(tx)
    const id = mcpai()
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: id, pix: true })
    await recusado(tx, sp => inserir(sp, { conta: b.contaId, grupo: b.grupoId, mcpai: id, pix: true }),
      { codigo: '23505', constraint: 'open_finance_contas_conta_mcpai_pix_key' })
  }))

test('com legado nas duas linhas, PIX em dois grupos é gravado; tirar o legado da primeira é gravado; tirar o da segunda, com a primeira já sem legado, é recusado', () =>
  emTransacaoDesfeita(async tx => {
    const { a, a2 } = await cenario(tx)
    const id = mcpai()
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: id, pix: true, legado: true })
    await inserir(tx, { conta: a.contaId, grupo: a2, mcpai: id, pix: true, legado: true })
    await tx.execute(sql`update open_finance_contas set legado_dois_grupos = false where grupo_id = ${a.grupoId}`)
    await recusado(tx, sp => sp.execute(sql`update open_finance_contas set legado_dois_grupos = false where grupo_id = ${a2}`),
      { codigo: '23505', constraint: 'open_finance_contas_conta_mcpai_pix_key' })
  }))

test('pix_custo_taxa: 0,10 é gravado; 0,1001 e valor negativo são recusados', () =>
  emTransacaoDesfeita(async tx => {
    const { a } = await cenario(tx)
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: mcpai(), taxa: '0.10' })
    await recusado(tx, sp => inserir(sp, { conta: a.contaId, grupo: a.grupoId, mcpai: mcpai(), taxa: '0.1001' }),
      { codigo: '23514', constraint: 'open_finance_contas_pix_custo_taxa_check' })
    await recusado(tx, sp => inserir(sp, { conta: a.contaId, grupo: a.grupoId, mcpai: mcpai(), taxa: '-0.01' }),
      { codigo: '23514', constraint: 'open_finance_contas_pix_custo_taxa_check' })
  }))

test('titular_documento com 11 ou 14 dígitos é gravado; com pontuação ou 13 dígitos é recusado; tipo fora da lista é recusado', () =>
  emTransacaoDesfeita(async tx => {
    const { a } = await cenario(tx)
    const linha = (extra: Partial<Linha>) => ({ conta: a.contaId, grupo: a.grupoId, mcpai: mcpai(), ...extra })
    await inserir(tx, linha({ titular: '12345678901' }))
    await inserir(tx, linha({ titular: '12345678000199' }))
    await recusado(tx, sp => inserir(sp, linha({ titular: '123.456.789-01' })),
      { codigo: '23514', constraint: 'open_finance_contas_titular_documento_check' })
    await recusado(tx, sp => inserir(sp, linha({ titular: '1234567890123' })),
      { codigo: '23514', constraint: 'open_finance_contas_titular_documento_check' })
    await inserir(tx, linha({ tipo: 'cartao' }))
    await recusado(tx, sp => inserir(sp, linha({ tipo: 'credito' })),
      { codigo: '23514', constraint: 'open_finance_contas_tipo_check' })
  }))

test('despesa com despesa_desde nulo é gravada (desde o começo, da conversão)', () =>
  emTransacaoDesfeita(async tx => {
    const { a } = await cenario(tx)
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: mcpai(), despesa: true, despesaDesde: null })
    assert.equal(await quantas(tx, a.contaId), 1)
  }))

test('a mesma conta do mcp.ai duas vezes no mesmo grupo é recusada', () =>
  emTransacaoDesfeita(async tx => {
    const { a } = await cenario(tx)
    const id = mcpai()
    await inserir(tx, { conta: a.contaId, grupo: a.grupoId, mcpai: id })
    await recusado(tx, sp => inserir(sp, { conta: a.contaId, grupo: a.grupoId, mcpai: id }),
      { codigo: '23505', constraint: 'open_finance_contas_grupo_conta_mcpai_key' })
  }))

test('open_finance_conversoes: a primeira conversão do grupo é gravada; a segunda do mesmo grupo é recusada', () =>
  emTransacaoDesfeita(async tx => {
    const { a } = await cenario(tx)
    await tx.execute(sql`insert into open_finance_conversoes (grupo_id, conferencia) values (${a.grupoId}, ${'{"contas": 2}'}::jsonb)`)
    await recusado(tx, sp => sp.execute(sql`insert into open_finance_conversoes (grupo_id, conferencia) values (${a.grupoId}, ${'{"contas": 3}'}::jsonb)`),
      { codigo: '23505', constraint: 'open_finance_conversoes_pkey' })
  }))
