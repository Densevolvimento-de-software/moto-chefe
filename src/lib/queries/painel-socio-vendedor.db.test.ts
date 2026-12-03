// Teste de banco do líquido do sócio com um vendedor escolhido (#444): getKPIs com a base da comissão, filtrado
// pelo vendedor, só nas lojas do grupo do sócio. Conta A x Conta B no mesmo banco.
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Dashboard = typeof import('@/lib/queries/dashboard')
let db: typeof import('@/lib/db')['db']
let dashboard: Dashboard

before(async () => {
  ;({ db } = await import('@/lib/db'))
  dashboard = await import('@/lib/queries/dashboard')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const periodo = { dataInicio: '2026-12-01', dataFim: '2026-12-31' }

async function semearGrupo(prefixo: string): Promise<Base> {
  return semearContaBase(db, { prefixo, nome: sufixo(), cnpj: cnpj() })
}

async function semearVendedorComVenda(base: Base, valor: number, liquido: number) {
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', rotulo: `vend-${sufixo()}`, comConta: true })
  const modeloId = await semearModelo(db, `P44 ${sufixo()}`)
  const venda = await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedor, modeloId, em: '2026-12-10 12:00:00-03' }, [], { valor })
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, valor_liquido, tipo, venda_id, conciliado)
    values (${base.grupoId}, 'cielo', '2026-12-10', ${randomUUID()}, ${valor}, ${liquido}, 'credito', ${venda}, true)`)
  return vendedor
}

test('sócio escolhe o vendedor: o faturamento líquido é a base da comissão (venda menos a taxa da maquininha)', async () => {
  const base = await semearGrupo('P44A')
  const vendedor = await semearVendedorComVenda(base, 10000, 9700)
  const k = await dashboard.getKPIs({ ...periodo, lojaId: [base.lojaId], vendedorId: vendedor }, { useLiquidoValue: true })
  assert.equal(Number(k.faturamento), 9700)
})

test('sócio de outra Conta, com o id de um vendedor da Conta A, não vê o líquido dele', async () => {
  const baseA = await semearGrupo('P44B')
  const vendedorA = await semearVendedorComVenda(baseA, 10000, 9700)
  const baseB = await semearGrupo('P44C')
  const k = await dashboard.getKPIs({ ...periodo, lojaId: [baseB.lojaId], vendedorId: vendedorA }, { useLiquidoValue: true })
  assert.equal(Number(k.faturamento), 0)
})
