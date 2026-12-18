// Teste de banco (#514): o compromisso automático "folha_pagamento" do Contas a Pagar segue a forma do grupo.
// Chama a ação pública (listarContasDoMesAction), o mesmo caminho da tela. Só as Contas que semeou.
import { before, after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearModelo, semearUsuario } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let usuario = { id: '', papel: 'admin_geral', lojaId: '' as string | null, contaId: '' as string | null, papeisExtras: [] as string[] }
const mocks = [
  mock.module('@/lib/auth', { namedExports: {
    getUsuarioLogado: async () => usuario,
    temPapel: (u: { papel: string; papeisExtras?: string[] | null }, p: string) => u.papel === p || (u.papeisExtras ?? []).includes(p),
  } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

let db: typeof import('@/lib/db')['db']
let acoes: typeof import('@/app/(dashboard)/contas-pagar/actions')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  acoes = await import('@/app/(dashboard)/contas-pagar/actions')
})
after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Forma = 'sem_forma' | 'forma_1' | 'forma_2'

/** Conta com um vendedor (venda de 100 mil conciliada, líquido 80 mil, e 20 mil pendente), regra de 1% e a conta automática. */
async function semearConta(prefixo: string, forma: Forma) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo, nome: suf, cnpj: cnpjDeTeste() })
  const adminId = await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'admin' })
  const vendedorId = await semearUsuario(db, base, { papel: 'vendedor' })
  const modeloId = await semearModelo(db, `${prefixo} ${suf}`)
  await db.execute(sql`insert into folha_regras_comissao (usuario_id, tipo, base, percentual) values (${vendedorId}, 'comissao', 'padrao', 1)`)
  if (forma !== 'sem_forma') {
    await db.execute(sql`insert into forma_comissao_grupo (grupo_id, vigencia_inicio, forma, criado_por)
      values (${base.grupoId}, '2026-01', ${forma}, ${adminId})`)
  }
  const venda = await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedorId, modeloId, em: '2026-09-10 12:00:00-03' }, [], { valor: 100000 })
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, valor_liquido, tipo, venda_id, conciliado)
    values (${base.grupoId}, 'cielo', '2026-09-10', ${randomUUID()}, 100000, 80000, 'credito', ${venda}, true)`)
  await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedorId, modeloId, em: '2026-09-11 12:00:00-03' }, [], { valor: 20000 })
  await db.execute(sql`insert into contas_pagar (grupo_id, descricao, tipo, formula_base, formula_percentual, formula_mes_ref, dia_vencimento, criado_por)
    values (${base.grupoId}, 'Folha do mês', 'automatica', 'folha_pagamento', 100, 'corrente', 10, ${adminId})`)
  return { ...base, adminId }
}
type Conta = Awaited<ReturnType<typeof semearConta>>

/** O compromisso gerado pela ação para o mês, como a tela lê. */
async function compromissoDaFolha(c: Conta) {
  usuario = { id: c.adminId, papel: 'admin_geral', lojaId: c.lojaId, contaId: c.contaId, papeisExtras: [] }
  const { doMes: ocorrencias } = await acoes.listarContasDoMesAction('2026-09')
  const folha = ocorrencias.filter(o => o.descricao === 'Folha do mês')
  assert.equal(folha.length, 1)
  return Number(folha[0].valor)
}

test('Contas a Pagar, forma 1: o compromisso da folha usa o valor cheio das motos (1% de 120 mil = 1.200)', async () => {
  const a = await semearConta('CPF514A', 'forma_1')
  assert.equal(await compromissoDaFolha(a), 1200)
})

test('Contas a Pagar, forma 2: o compromisso segue no líquido (1% de 100 mil = 1.000)', async () => {
  const b = await semearConta('CPF514B', 'forma_2')
  assert.equal(await compromissoDaFolha(b), 1000)
})

test('Contas a Pagar, sem forma: compromisso no líquido', async () => {
  const c = await semearConta('CPF514C', 'sem_forma')
  assert.equal(await compromissoDaFolha(c), 1000)
})

// #964: a observação do cadastro da conta aparece na lista do mês e nas atrasadas, para qualquer mês.
const CHAVE_PIX_LONGA = `Pix chave ${'a1b2c3d4'.repeat(8)} titular Fornecedor Sintético`

/** Conta com uma conta única que vence em setembro de 2026; `observacao` null = cadastrada sem observação. */
async function semearContaUnica(prefixo: string, observacao: string | null) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo, nome: suf, cnpj: cnpjDeTeste() })
  const adminId = await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'admin' })
  await db.execute(sql`insert into contas_pagar (grupo_id, descricao, tipo, valor, data_vencimento, observacao, criado_por)
    values (${base.grupoId}, 'Aluguel do galpão', 'unica', 1500, '2026-09-10', ${observacao}, ${adminId})`)
  usuario = { id: adminId, papel: 'admin_geral', lojaId: base.lojaId, contaId: base.contaId, papeisExtras: [] }
  return base
}

test('Contas a Pagar, observação do cadastro: a conta do mês traz o texto cadastrado', async () => {
  await semearContaUnica('CPO964A', CHAVE_PIX_LONGA)
  const { doMes } = await acoes.listarContasDoMesAction('2026-09')
  assert.deepEqual(doMes.map(o => [o.descricao, o.observacao]), [['Aluguel do galpão', CHAVE_PIX_LONGA]])
})

test('Contas a Pagar, observação do cadastro: a atrasada de mês anterior traz o texto cadastrado', async () => {
  await semearContaUnica('CPO964B', CHAVE_PIX_LONGA)
  await acoes.listarContasDoMesAction('2026-09') // gera a ocorrência de setembro, que fica em aberto
  const { doMes, atrasadas } = await acoes.listarContasDoMesAction('2026-10')
  assert.deepEqual(doMes, [])
  assert.deepEqual(atrasadas.map(o => [o.descricao, o.observacao]), [['Aluguel do galpão', CHAVE_PIX_LONGA]])
})

test('Contas a Pagar, observação do cadastro: conta sem observação vem null, e a Conta B não vê o texto da Conta A', async () => {
  await semearContaUnica('CPO964C', CHAVE_PIX_LONGA)
  await acoes.listarContasDoMesAction('2026-09') // a ocorrência da Conta A já existe no banco quando a B lista
  await semearContaUnica('CPO964D', null)
  const { doMes, atrasadas } = await acoes.listarContasDoMesAction('2026-09')
  assert.deepEqual(doMes.map(o => [o.descricao, o.observacao]), [['Aluguel do galpão', null]])
  assert.deepEqual(atrasadas, [])
})
