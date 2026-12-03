// Busca por número na lista de vendas de peça (#489). "123" tem que achar a venda nº 123 da própria loja; a mesma
// numeração em outra Conta não aparece; a busca por nome segue igual. Fronteira mockada: login, cookie do grupo e
// revalidatePath. A numeração não é única no banco: as duas Contas usam o mesmo 123 de propósito.
import { after, before, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Sessao
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => undefined } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let listarVendasPecasAction: typeof import('./actions')['listarVendasPecasAction']
const PREFIXO = 'BUSCAVP489'
type Cenario = Base & { aux: string }
let A: Cenario
let B: Cenario
let vendaA123: string
let vendaB123: string
let vendaCpfA: string
const CPF_DA_VENDA = '52998224725'

async function semear(nome: string, cnpj: string): Promise<Cenario> {
  const base = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  const aux = await db.transaction(tx => semearUsuario(tx, base, { papel: 'aux_adm' }))
  return { ...base, aux }
}

async function semearVenda(c: Cenario, numero: number, cliente: string, documento = ''): Promise<string> {
  return idDoInsert(db, sql`insert into vendas_pecas (loja_id, vendedor_id, cliente_nome, cliente_documento, forma_pagamento,
      pagamentos, valor_total, data_venda, numero)
    values (${c.lojaId}, ${c.aux}, ${`${PREFIXO} ${cliente}`}, ${documento}, 'dinheiro', '[{"tipo":"dinheiro","valor":100}]'::jsonb, 100, now(), ${numero})
    returning id`)
}

const como = (c: Cenario) => {
  sessao = sessaoDe({ lojaId: c.lojaId, contaId: c.contaId }, 'aux_adm', c.aux)
}
const idsDe = (vendas: { id: string }[]) => vendas.map(v => v.id)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarVendasPecasAction } = await import('./actions'))
  A = await semear('A', '00000000000891')
  B = await semear('B', '00000000000892')
  vendaA123 = await semearVenda(A, 123, 'Maria')
  vendaB123 = await semearVenda(B, 123, 'Bia')
  vendaCpfA = await semearVenda(A, 4501, 'Carlos', CPF_DA_VENDA)
})

after(async () => {
  try {
    const contaIds = [A.contaId, B.contaId]
    const lojasDas = sql`(select id from lojas where grupo_id in (select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[])))`
    await db.execute(sql`delete from vendas_pecas where loja_id in ${lojasDas}`)
    await db.transaction(tx => apagarContasSemeadas(tx, { contaIds, prefixo: PREFIXO }))
  } finally {
    mocks.forEach(m => m.restore())
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

describe('listarVendasPecasAction: busca por número (#489)', () => {
  test('"123" acha a venda nº 123 da própria loja', async () => {
    como(A)
    const vendas = await listarVendasPecasAction({ q: '123' })
    assert.deepEqual(vendas.map(v => v.numero), [123])
    assert.deepEqual(idsDe(vendas), [vendaA123])
  })

  test('a mesma numeração na outra Conta não aparece na busca', async () => {
    como(B)
    assert.deepEqual(idsDe(await listarVendasPecasAction({ q: '123' })), [vendaB123])
    como(A)
    assert.ok(!idsDe(await listarVendasPecasAction({ q: '123' })).includes(vendaB123))
  })

  test('CPF de 11 dígitos sem pontuação não dá erro e acha a venda pelo documento', async () => {
    como(A)
    const vendas = await listarVendasPecasAction({ q: CPF_DA_VENDA })
    assert.deepEqual(idsDe(vendas), [vendaCpfA])
  })

  test('a busca por nome do cliente segue igual', async () => {
    como(A)
    assert.deepEqual(idsDe(await listarVendasPecasAction({ q: 'Maria' })), [vendaA123])
  })
})
