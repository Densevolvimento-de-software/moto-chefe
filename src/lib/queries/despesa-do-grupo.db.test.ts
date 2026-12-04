// Teste de banco: a despesa sem loja (estrutura do grupo, #472) de um grupo não entra na leitura de outro grupo da
// mesma Conta, nem quando a leitura filtra uma loja dele. Dados gravados de verdade e apagados no after. Os arquivos do
// test:db rodam em paralelo no mesmo banco: o prefixo e os CNPJs são deste teste, e o período é de agosto de 2026.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const PREFIXO = 'DS472'
const INICIO = new Date('2026-08-01T03:00:00Z')
const FIM = new Date('2026-09-01T03:00:00Z')
const MES = { inicio: '2026-08-01', fim: '2026-08-31' }

let db: typeof import('@/lib/db')['db']
let fontesDespesaDoPeriodo: typeof import('@/lib/queries/dre')['fontesDespesaDoPeriodo']
let buscarSaidasDoBanco: typeof import('@/app/(dashboard)/despesas/open-finance')['buscarSaidasDoBanco']
let despesasManuaisDoPeriodo: typeof import('@/lib/despesas-manuais')['despesasManuaisDoPeriodo']

// Conta A com dois grupos (A1 e A2) e Conta B com um grupo. Cada grupo tem uma loja e uma estrutura (loja nula).
let a1: Base
let a2: Base
let b: Base
let usuarioA1: string
let usuarioB: string

const gruposSemeados = () => [a1.grupoId, a2.grupoId, b.grupoId]
const lojasSemeadas = () => [a1.lojaId, a2.lojaId, b.lojaId]

async function lancarManual(base: Base, usuarioId: string, lojaId: string | null, descricao: string) {
  await db.execute(sql`insert into despesas (grupo_id, loja_id, usuario_id, categoria, descricao, valor, data, forma_pagamento, banco)
    values (${base.grupoId}, ${lojaId}, ${usuarioId}, 'Estrutura DS472', ${descricao}, '100', '2026-08-10', 'PIX', 'Banco DS472')`)
}

async function saidaDoBanco(base: Base, lojaId: string | null, descricao: string) {
  await db.execute(sql`insert into despesas_open_finance (grupo_id, conta_id, banco, transacao_id, data, valor, categoria, descricao, loja_id)
    values (${base.grupoId}, ${`conta-${PREFIXO.toLowerCase()}`}, 'Banco DS472', ${`tx-ds472-${randomUUID()}`},
      '2026-08-10T12:00:00Z', '80', 'Estrutura DS472', ${descricao}, ${lojaId})`)
}

async function caixaDaLoja(usuarioId: string, lojaId: string, valor: string, descricao: string) {
  await db.execute(sql`insert into lancamentos_caixa (loja_id, usuario_id, tipo, categoria, descricao, valor, data)
    values (${lojaId}, ${usuarioId}, 'saida', 'Estrutura DS472', ${descricao}, ${valor}, '2026-08-10')`)
}

const descricoes = (linhas: { descricao: string | null }[]) => linhas.map(l => l.descricao ?? '').sort()

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ fontesDespesaDoPeriodo } = await import('@/lib/queries/dre'))
  ;({ buscarSaidasDoBanco } = await import('@/app/(dashboard)/despesas/open-finance'))
  ;({ despesasManuaisDoPeriodo } = await import('@/lib/despesas-manuais'))

  a1 = await semearContaBase(db, { prefixo: PREFIXO, nome: 'A1', cnpj: '47200000000101' })
  const g2 = await semearGrupo(db, a1.contaId, { prefixo: PREFIXO, nome: 'A2', cnpj: '47200000000202' })
  a2 = { prefixo: PREFIXO, nome: 'A2', contaId: a1.contaId, grupoId: g2.grupoId, lojaId: g2.lojaId }
  b = await semearContaBase(db, { prefixo: PREFIXO, nome: 'B', cnpj: '47200000000303' })

  usuarioA1 = await semearUsuario(db, a1, { papel: 'aux_adm', rotulo: 'a1', comConta: true })
  usuarioB = await semearUsuario(db, b, { papel: 'aux_adm', rotulo: 'b', comConta: true })

  await lancarManual(a1, usuarioA1, null, 'A1 estrutura manual')
  await lancarManual(a1, usuarioA1, a1.lojaId, 'A1 loja manual')
  await lancarManual(a2, usuarioA1, null, 'A2 estrutura manual')
  await lancarManual(b, usuarioB, null, 'B estrutura manual')
  await lancarManual(b, usuarioB, b.lojaId, 'B loja manual')
  await saidaDoBanco(a1, null, 'A1 estrutura saída')
  await saidaDoBanco(a2, null, 'A2 estrutura saída')
  await saidaDoBanco(b, null, 'B estrutura saída')
  await saidaDoBanco(b, b.lojaId, 'B loja saída')
  await caixaDaLoja(usuarioA1, a1.lojaId, '50', 'A1 caixa saída')
  await caixaDaLoja(usuarioB, b.lojaId, '60', 'B caixa saída')
})

after(async () => {
  await db.execute(sql`delete from despesas_open_finance where grupo_id = any(${sql.param(gruposSemeados())}::uuid[])`)
  await db.execute(sql`delete from despesas where grupo_id = any(${sql.param(gruposSemeados())}::uuid[])`)
  await db.execute(sql`delete from lancamentos_caixa where loja_id = any(${sql.param(lojasSemeadas())}::uuid[])`)
  await apagarContasSemeadas(db, { contaIds: [a1.contaId, b.contaId], prefixo: PREFIXO })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('filtro da loja de B lido pelo grupo A: a estrutura de A não entra (manual nem saída do banco)', async () => {
  const r = await fontesDespesaDoPeriodo(a1.grupoId, [b.lojaId], INICIO, FIM, { soLojas: true })
  assert.deepEqual(descricoes(r.manuais), [], 'nenhuma manual de A1, A2 ou B')
  assert.deepEqual(descricoes(r.banco), [], 'nenhuma saída de A1, A2 ou B')
})

test('grupo B lendo a própria loja: entra a estrutura de B e a loja de B; a de A não', async () => {
  const r = await fontesDespesaDoPeriodo(b.grupoId, [b.lojaId], INICIO, FIM, { soLojas: true })
  assert.deepEqual(descricoes(r.manuais), ['B estrutura manual', 'B loja manual'])
  assert.deepEqual(descricoes(r.banco), ['B estrutura saída', 'B loja saída'])
})

test('grupo A lendo a própria loja: entra a estrutura de A1, não a de A2 nem a de B', async () => {
  const r = await fontesDespesaDoPeriodo(a1.grupoId, [a1.lojaId], INICIO, FIM, { soLojas: true })
  assert.deepEqual(descricoes(r.manuais), ['A1 estrutura manual', 'A1 loja manual'])
  assert.deepEqual(descricoes(r.banco), ['A1 estrutura saída'])
})

test('Conta B lendo lojas da Conta A: nenhuma despesa de A aparece', async () => {
  const r = await fontesDespesaDoPeriodo(b.grupoId, [a1.lojaId, a2.lojaId], INICIO, FIM, { soLojas: true })
  const deA = (linhas: { descricao: string | null }[]) => linhas.map(l => l.descricao ?? '').filter(d => d.startsWith('A'))
  assert.deepEqual(deA(r.manuais), [], 'manual de A não entra na Conta B')
  assert.deepEqual(deA(r.banco), [], 'saída de A não entra na Conta B')
})

test('caixa: a saída da loja de A1 não entra na leitura de B, nem com o filtro dessa loja; a da loja de B entra', async () => {
  const daLojaDeB = await fontesDespesaDoPeriodo(b.grupoId, [b.lojaId], INICIO, FIM, { soLojas: true })
  assert.deepEqual(descricoes(daLojaDeB.caixa), ['B caixa saída'], 'a própria loja de B traz o caixa de B')
  const daLojaDeA1 = await fontesDespesaDoPeriodo(b.grupoId, [a1.lojaId], INICIO, FIM, { soLojas: true })
  assert.deepEqual(descricoes(daLojaDeA1.caixa), [], 'o caixa da loja de A1 não entra na leitura de B')
})

test('saídas do banco: a leitura do grupo B não traz a estrutura nem a saída da loja de A', async () => {
  const grupoB = { id: b.grupoId, contaId: b.contaId }
  const linhas = await buscarSaidasDoBanco(grupoB, INICIO, FIM, usuarioB)
  assert.deepEqual(descricoes(linhas.linhas), ['B estrutura saída', 'B loja saída'])
})

test('lançamentos manuais: a leitura do grupo B não traz a estrutura de A', async () => {
  const grupoB = { id: b.grupoId, contaId: b.contaId }
  const linhas = await despesasManuaisDoPeriodo(grupoB, MES)
  assert.deepEqual(descricoes(linhas), ['B estrutura manual', 'B loja manual'])
})
