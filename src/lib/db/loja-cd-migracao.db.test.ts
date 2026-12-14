// Teste de banco (#631, 0260): venda, pedido de venda e reserva não ficam numa loja do tipo cd, nem por insert nem por troca de
// loja, mesmo por SQL fora do app. É a segunda rede: o servidor já recusa antes (loja-cd-venda.db.test.ts). Cada caso desfaz o que gravou.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, idDoInsert, nomeDeTeste, semearContaBase, semearLoja, semearMoto, semearUsuario, type Executor } from '@/test/semear-conta'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const P = 'CD631M'

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db

before(async () => { ({ db } = await import('@/lib/db')) })
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await corpo(tx); throw new Desfazer() }), Desfazer)
}

/** Recusa do gatilho: check_violation, o nome do gatilho em `constraint` e a frase do CD. Num savepoint, como `recusado`. */
const recusadoPeloGatilho = (tx: Tx, gatilho: string, fn: (sp: Executor) => Promise<unknown>) =>
  assert.rejects(tx.transaction(fn), (e: unknown) => {
    const causa = (e as { cause?: { code?: string; constraint?: string; message?: string } }).cause
    return causa?.code === '23514' && causa.constraint === gatilho && causa.message === FRASE_CD_SO_MOTO
  })

type Ctx = { lojaId: string; vendedorId: string }

// A moto e o pedido ficam na loja comum: só a coluna `loja_id` da linha de teste muda de um caso para o outro.
const inserirPedido = async (tx: Executor, lojaId: string, c: Ctx) => idDoInsert(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
  values (${await semearMoto(tx, c.lojaId)}, ${lojaId}, ${c.vendedorId}, 'efetivado') returning id`)
const inserirReserva = async (tx: Executor, lojaId: string, c: Ctx) => idDoInsert(tx, sql`insert into reservas (moto_id, loja_id, vendedor_id, valor_reserva, meio_pagamento, data_prevista_finalizacao, status)
  values (${await semearMoto(tx, c.lojaId)}, ${lojaId}, ${c.vendedorId}, 500, 'pix', current_date, 'ativa') returning id`)
async function inserirVenda(tx: Executor, lojaId: string, c: Ctx) {
  const motoId = await semearMoto(tx, c.lojaId)
  const pedidoId = await idDoInsert(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
    values (${motoId}, ${c.lojaId}, ${c.vendedorId}, 'efetivado') returning id`)
  return idDoInsert(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, cliente_email, valor, forma_pagamento)
    values (${pedidoId}, ${motoId}, ${lojaId}, ${c.vendedorId}, ${c.vendedorId}, 'Cliente', '52998224725', 'c@teste.invalid', 1000, 'pix') returning id`)
}

const TABELAS = [
  { tabela: 'pedidos_venda', gatilho: 'pedidos_venda_loja_cd', inserir: inserirPedido },
  { tabela: 'reservas', gatilho: 'reservas_loja_cd', inserir: inserirReserva },
  { tabela: 'vendas', gatilho: 'vendas_loja_cd', inserir: inserirVenda },
] as const

async function cenario(tx: Tx) {
  const base = await semearContaBase(tx, { prefixo: P, nome: 'Conta', cnpj: cnpjDeTeste() })
  const cdId = await idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values (${nomeDeTeste(P, 'CD', 'Loja')}, 'C', 'R', ${base.grupoId}, 'cd') returning id`)
  const outraLojaId = await semearLoja(tx, base.grupoId, nomeDeTeste(P, 'Outra', 'Loja'))
  const vendedorId = await semearUsuario(tx, base, { papel: 'vendedor' })
  return { base, cdId, outraLojaId, c: { lojaId: base.lojaId, vendedorId } satisfies Ctx }
}

const lojaDa = async (tx: Tx, tabela: string, id: string) =>
  ((await tx.execute(sql`select loja_id from ${sql.raw(tabela)} where id = ${id}`)) as unknown as { rows: { loja_id: string }[] }).rows[0].loja_id

for (const t of TABELAS) {
  test(`${t.tabela}: insert e troca de loja para o CD são recusados com a frase do CD; a loja comum segue`, () => emTransacaoDesfeita(async tx => {
    const { base, cdId, outraLojaId, c } = await cenario(tx)
    const id = await t.inserir(tx, base.lojaId, c)
    assert.equal(await lojaDa(tx, t.tabela, id), base.lojaId, 'a loja comum grava')
    await recusadoPeloGatilho(tx, t.gatilho, sp => t.inserir(sp, cdId, c))
    await recusadoPeloGatilho(tx, t.gatilho, sp => sp.execute(sql`update ${sql.raw(t.tabela)} set loja_id = ${cdId} where id = ${id}`))
    await tx.execute(sql`update ${sql.raw(t.tabela)} set loja_id = ${outraLojaId} where id = ${id}`)
    assert.equal(await lojaDa(tx, t.tabela, id), outraLojaId, 'trocar para outra loja comum passa')
  }))
}

test('o gatilho só olha a troca de loja: reserva e venda que já estão numa loja que virou CD seguem editáveis', () => emTransacaoDesfeita(async tx => {
  const { base, c } = await cenario(tx)
  const lojaQueVira = await semearLoja(tx, base.grupoId, nomeDeTeste(P, 'Vira CD', 'Loja'))
  const reservaId = await inserirReserva(tx, lojaQueVira, c)
  const vendaId = await inserirVenda(tx, lojaQueVira, c)
  await tx.execute(sql`update lojas set tipo = 'cd', cnpj_grupo_id = null where id = ${lojaQueVira}`)
  await tx.execute(sql`update reservas set status = 'cancelada' where id = ${reservaId}`)
  await tx.execute(sql`update vendas set valor = 1200 where id = ${vendaId}`)
  assert.equal(await lojaDa(tx, 'reservas', reservaId), lojaQueVira)
  assert.equal(await lojaDa(tx, 'vendas', vendaId), lojaQueVira)
}))
