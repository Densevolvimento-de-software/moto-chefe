// Teste de banco: o já vendido do vendedor no mês (#442) é o valor cheio da venda, só das lojas do grupo
// pedido e no mês de Brasília. Cada teste usa só as vendas que semeou (sem transação: a função lê pelo `db`).
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearLoja, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let vendidoDoVendedorNoMes: typeof import('@/lib/queries/metas')['vendidoDoVendedorNoMes']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ vendidoDoVendedorNoMes } = await import('@/lib/queries/metas'))
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

async function semearVendedor(base: Base, rotulo: string) {
  const modeloId = await semearModelo(db, `MET442L ${rotulo}`)
  const usuarioId = await semearUsuario(db, base, { papel: 'vendedor', rotulo: `${rotulo}-${sufixo()}` })
  return { usuarioId, modeloId }
}

async function venda(base: Base, vendedor: { usuarioId: string; modeloId: string }, em: string, valor: number, lojaId = base.lojaId) {
  return semearVendaMoto(db, { lojaId, usuarioId: vendedor.usuarioId, modeloId: vendedor.modeloId, em }, [], { valor })
}

async function conciliar(grupoId: string, vendaId: string, bruto: number, liquido: number) {
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, valor_liquido, tipo, venda_id, conciliado)
    values (${grupoId}, 'cielo', '2026-12-10', ${randomUUID()}, ${bruto}, ${liquido}, 'credito', ${vendaId}, true)`)
}

test('venda com taxa da maquininha conta o valor cheio (10000, líquido 9700); venda sem conciliação conta o cheio também', async () => {
  const base = await semearContaBase(db, { prefixo: 'MET442L', nome: sufixo(), cnpj: cnpj() })
  const v = await semearVendedor(base, 'liq')
  const comCartao = await venda(base, v, '2026-12-10 12:00:00-03', 10000)
  await conciliar(base.grupoId, comCartao, 10000, 9700)
  await venda(base, v, '2026-12-11 12:00:00-03', 5000)
  const total = await vendidoDoVendedorNoMes(base.grupoId, 2026, 12, v.usuarioId)
  assert.equal(total.get(v.usuarioId), 15000)
})

test('o mês é o de Brasília: 31/12 às 22h entra em dezembro; 1º/01 às 00:30 entra em janeiro', async () => {
  const base = await semearContaBase(db, { prefixo: 'MET442L', nome: sufixo(), cnpj: cnpj() })
  const v = await semearVendedor(base, 'mes')
  await venda(base, v, '2026-12-31 22:00:00-03', 1000)
  await venda(base, v, '2027-01-01 00:30:00-03', 2000)
  assert.equal((await vendidoDoVendedorNoMes(base.grupoId, 2026, 12, v.usuarioId)).get(v.usuarioId), 1000)
  assert.equal((await vendidoDoVendedorNoMes(base.grupoId, 2027, 1, v.usuarioId)).get(v.usuarioId), 2000)
})

test('venda do mesmo vendedor numa loja de outro grupo (outra Conta) não entra na conta deste grupo', async () => {
  const base = await semearContaBase(db, { prefixo: 'MET442L', nome: sufixo(), cnpj: cnpj() })
  const outra = await semearContaBase(db, { prefixo: 'MET442L', nome: sufixo(), cnpj: cnpj() })
  const v = await semearVendedor(base, 'fora')
  await venda(base, v, '2026-12-10 12:00:00-03', 1000)
  await venda(base, v, '2026-12-10 13:00:00-03', 7000, outra.lojaId)
  assert.equal((await vendidoDoVendedorNoMes(base.grupoId, 2026, 12, v.usuarioId)).get(v.usuarioId), 1000)
})

test('sem o usuário, devolve o total de cada vendedor do grupo; com o usuário, só o dele', async () => {
  const base = await semearContaBase(db, { prefixo: 'MET442L', nome: sufixo(), cnpj: cnpj() })
  const loja2 = await semearLoja(db, base.grupoId, `MET442L loja2 ${sufixo()}`)
  const ana = await semearVendedor(base, 'ana')
  const bia = await semearVendedor(base, 'bia')
  await venda(base, ana, '2026-12-10 12:00:00-03', 3000)
  await venda(base, bia, '2026-12-10 12:00:00-03', 4000, loja2)
  const todos = await vendidoDoVendedorNoMes(base.grupoId, 2026, 12)
  assert.equal(todos.get(ana.usuarioId), 3000)
  assert.equal(todos.get(bia.usuarioId), 4000)
  const so = await vendidoDoVendedorNoMes(base.grupoId, 2026, 12, bia.usuarioId)
  assert.deepEqual([...so.keys()], [bia.usuarioId])
})

test('vendedor sem venda no mês fica fora do mapa (quem chama usa zero)', async () => {
  const base = await semearContaBase(db, { prefixo: 'MET442L', nome: sufixo(), cnpj: cnpj() })
  const v = await semearVendedor(base, 'nada')
  assert.equal((await vendidoDoVendedorNoMes(base.grupoId, 2026, 12, v.usuarioId)).get(v.usuarioId), undefined)
})
