// Teste de banco (#514, ADR-0025): a Folha lê a forma do próprio grupo e, na forma 1, o valor cheio da
// moto bate com o painel (getKPIs). Cada teste usa só as Contas que semeou; roda no Postgres descartável.
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearModelo, semearUsuario } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let folha: typeof import('@/lib/queries/folha')
let dashboard: typeof import('@/lib/queries/dashboard')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  folha = await import('@/lib/queries/folha')
  dashboard = await import('@/lib/queries/dashboard')
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Forma = 'sem_forma' | 'forma_1' | 'forma_2'

async function semearConta(prefixo: string) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo, nome: suf, cnpj: cnpjDeTeste() })
  const vendedorId = await semearUsuario(db, base, { papel: 'vendedor' })
  const adminId = await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'admin' })
  const modeloId = await semearModelo(db, `${prefixo} ${suf}`)
  await db.execute(sql`insert into folha_regras_comissao (usuario_id, tipo, base, percentual) values (${vendedorId}, 'comissao', 'padrao', 1)`)
  return { ...base, vendedorId, adminId, modeloId }
}
type Conta = Awaited<ReturnType<typeof semearConta>>

// Sem forma = sem linha na tabela (grupo novo). Forma vale desde 2026-01.
async function fixarForma(c: Conta, forma: Forma) {
  if (forma === 'sem_forma') return
  await db.execute(sql`insert into forma_comissao_grupo (grupo_id, vigencia_inicio, forma, criado_por)
    values (${c.grupoId}, '2026-01', ${forma}, ${c.adminId})`)
}

/** Venda de moto em setembro (Brasília). Com `liquido`, a venda vem com cartão conciliado: bruto = valor. */
async function venda(c: Conta, valor: number, liquido?: number) {
  const id = await semearVendaMoto(db, { lojaId: c.lojaId, usuarioId: c.vendedorId, modeloId: c.modeloId, em: '2026-09-10 12:00:00-03' }, [], { valor })
  if (liquido !== undefined) {
    await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, valor_liquido, tipo, venda_id, conciliado)
      values (${c.grupoId}, 'cielo', '2026-09-10', ${randomUUID()}, ${valor}, ${liquido}, 'credito', ${id}, true)`)
  }
  return id
}

/** Venda cartão conciliada 100 mil (líquido 80 mil) + venda pendente de 20 mil: cheio 120 mil, líquido 100 mil. */
async function semearVendasDoMes(c: Conta) {
  await venda(c, 100000, 80000)
  await venda(c, 20000)
}

async function folhaDoVendedor(c: Conta, mes = '2026-09') {
  const dados = await folha.buscarDadosFolha({ mes, lojaIds: [c.lojaId], lojaIdsGrupo: [c.lojaId], grupoId: c.grupoId })
  const r = folha.agregarFolha(dados)
  return { formaDoMes: r.formaDoMes, vendedor: r.ativos.find(f => f.id === c.vendedorId)! }
}

test('forma 1: a comissão do vendedor usa o valor cheio, e o cheio bate com o painel (getKPIs)', async () => {
  const a = await semearConta('F514A')
  await fixarForma(a, 'forma_1')
  await semearVendasDoMes(a)
  const { formaDoMes, vendedor } = await folhaDoVendedor(a)
  const painel = await dashboard.getKPIs({ dataInicio: '2026-09-01', dataFim: '2026-09-30', vendedorId: a.vendedorId })
  assert.equal(formaDoMes, 'forma_1')
  assert.equal(vendedor.regras[0].valorBase, 120000)
  assert.equal(vendedor.regras[0].valorBase, painel.faturamento)   // a base da Folha é o mesmo número do painel
  assert.equal(vendedor.comissao, 1200)
})

test('forma do grupo não vaza: a Conta sem forma segue no líquido, mesmo com outra Conta em forma 1', async () => {
  const a = await semearConta('F514B')
  await fixarForma(a, 'forma_1')
  await semearVendasDoMes(a)
  const semForma = await semearConta('F514C')
  await semearVendasDoMes(semForma)
  const daA = await folhaDoVendedor(a)
  const daC = await folhaDoVendedor(semForma)
  assert.equal(daA.vendedor.comissao, 1200)
  assert.equal(daC.formaDoMes, 'sem_forma')
  assert.equal(daC.vendedor.regras[0].valorBase, 100000)  // líquido da Conta C
  assert.equal(daC.vendedor.comissao, 1000)
})

test('regressão (#514): forma 2 segue no líquido, centavo por centavo, com a mesma venda da forma 1', async () => {
  const b = await semearConta('F514D')
  await fixarForma(b, 'forma_2')
  await semearVendasDoMes(b)
  const { formaDoMes, vendedor } = await folhaDoVendedor(b)
  assert.equal(formaDoMes, 'forma_2')
  assert.equal(vendedor.regras[0].valorBase, 100000)
  assert.equal(vendedor.comissao, 1000)
  assert.equal(vendedor.regras[0].baseCheia, false)
})
