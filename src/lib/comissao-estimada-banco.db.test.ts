// Teste de banco: comissão estimada da forma 2 (#513). A taxa estimada é a da LOJA da venda (#882), e a conciliação
// tira a estimativa. Conta A x Conta B: o vendedor de um grupo não recebe a taxa nem as vendas do outro.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { vendas } from '@/lib/db/schema'
import { semearContaBase, semearLoja, semearModelo, semearUsuario } from '@/test/semear-conta'
import { semearLinhaDaMaquininha, semearPixRecebido, semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let estimaMod: typeof import('@/lib/comissao-estimada-banco')
let valorMod: typeof import('@/lib/queries/valor-liquido')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  estimaMod = await import('@/lib/comissao-estimada-banco')
  valorMod = await import('@/lib/queries/valor-liquido')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
// Tudo que o teste grava se desfaz no fim: nada fica no banco compartilhado do test:db.
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => { await corpo(tx); throw new Desfazer() })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}

const P = 'CE513'
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const PERIODO = { dataInicio: '2026-12-01', dataFim: '2026-12-31' }
const EM = '2026-12-02T15:00:00-03:00'

async function semear(tx: Tx) {
  const a = await semearContaBase(tx, { prefixo: P, nome: 'A', cnpj: cnpj() })
  const b = await semearContaBase(tx, { prefixo: P, nome: 'B', cnpj: cnpj() })
  const vendA = await semearUsuario(tx, a, { papel: 'vendedor', rotulo: 'vendA' })
  const vendB = await semearUsuario(tx, b, { papel: 'vendedor', rotulo: 'vendB' })
  const modeloId = await semearModelo(tx, `${P} ${randomUUID()}`)
  // Taxa de cartão à vista: 3% na loja do grupo A, 10% na do grupo B. Cada loja tem a sua.
  await tx.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${a.lojaId}, '{"1": 0.03}')`)
  await tx.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${b.lojaId}, '{"1": 0.10}')`)
  return { a, b, vendA, vendB, modeloId }
}

const cartao1x = (valor: number) => [{ tipo: 'cartao_credito', valor, parcelas: 1, operadora: 'stone' }]

test('taxa conhecida: R$ 1.000 no cartão 1x não conciliado, com taxa de 3%, estima R$ 30,00 de taxa e 1 venda pendente', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    const e = await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx)
    assert.deepEqual(e, { desconto: 30, vendasPendentes: 1, semTaxa: [] })
  })
})

test('duas lojas do mesmo grupo com taxas diferentes: cada venda entra pela taxa da sua loja (3% e 10%)', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    const lojaDez = await semearLoja(tx, a.grupoId, `${P} dez por cento`)
    await tx.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${lojaDez}, '{"1": 0.10}')`)
    await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    await semearVendaMoto(tx, { lojaId: lojaDez, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 130, vendasPendentes: 2, semTaxa: [] })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, { ...PERIODO, lojaId: [lojaDez] }, tx), { desconto: 100, vendasPendentes: 1, semTaxa: [] })
  })
})

test('venda numa loja sem linha de taxas: não estima o desconto e avisa que falta a taxa, sem usar a de outra loja do grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    const semLinha = await semearLoja(tx, a.grupoId, `${P} sem linha`)
    await semearVendaMoto(tx, { lojaId: semLinha, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 0, vendasPendentes: 1, semTaxa: ['1 parcela'] })
  })
})

test('a conciliação tira a estimativa: depois de a linha da maquininha cobrir a venda, desconto 0 e nenhuma venda pendente', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    const venda = await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 30, vendasPendentes: 1, semTaxa: [] })
    await semearLinhaDaMaquininha(tx, a.grupoId, { valor: 1000, alvo: { tipo: 'moto', id: venda }, tipo: 'credito' })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 0, vendasPendentes: 0, semTaxa: [] })
  })
})

test('Conta A x Conta B: cada grupo estima com a própria taxa, e a venda de um não entra na conta do outro', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, vendA, vendB, modeloId } = await semear(tx)
    await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    await semearVendaMoto(tx, { lojaId: b.lojaId, usuarioId: vendB, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })

    assert.deepEqual(await estimaMod.estimativaDoVendedor(b.grupoId, vendB, PERIODO, tx), { desconto: 100, vendasPendentes: 1, semTaxa: [] })
    // O vendedor de A consultando pelo grupo de B: a venda dele não é do grupo consultado.
    assert.deepEqual(await estimaMod.estimativaDoVendedor(b.grupoId, vendA, PERIODO, tx), { desconto: 0, vendasPendentes: 0, semTaxa: [] })
  })
})

test('grupo de outra Conta e grupo inexistente recebem a mesma resposta', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, vendA, modeloId } = await semear(tx)
    await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    const deOutraConta = await estimaMod.estimativaDoVendedor(b.grupoId, vendA, PERIODO, tx)
    const inexistente = await estimaMod.estimativaDoVendedor(randomUUID(), vendA, PERIODO, tx)
    assert.deepEqual(inexistente, deOutraConta)
  })
})

test('filtro de loja: com a loja no filtro, a venda de outra loja do mesmo grupo fica fora da estimativa', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    const lojaDois = await semearLoja(tx, a.grupoId, `${P} segunda`)
    await tx.execute(sql`insert into configuracao_taxas_loja (loja_id, taxas_cartao) values (${lojaDois}, '{"1": 0.03}')`)
    await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    await semearVendaMoto(tx, { lojaId: lojaDois, usuarioId: vendA, modeloId, em: EM }, cartao1x(1000), { valor: 1000 })
    const daLoja = { ...PERIODO, lojaId: [a.lojaId] }
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, daLoja, tx), { desconto: 30, vendasPendentes: 1, semTaxa: [] })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 60, vendasPendentes: 2, semTaxa: [] })
  })
})

test('cobertura parcial: a comissão e a estimativa não contam a mesma parte da venda', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    const pagamentos = [
      { tipo: 'cartao_credito', valor: 1000, parcelas: 1, operadora: 'stone' },
      { tipo: 'cartao_credito', valor: 500, parcelas: 1, operadora: 'stone' },
    ]
    const venda = await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, pagamentos, { valor: 1500 })
    const linha = await semearLinhaDaMaquininha(tx, a.grupoId, { valor: 1000, alvo: { tipo: 'moto', id: venda }, tipo: 'credito' })
    await tx.execute(sql`update conciliacoes_cartao set valor_liquido = 970 where id = ${linha}`)
    // Forma de agregado, como a do painel e da folha: sem ele o id da subconsulta sai sem qualificar e casa com a conciliação.
    const [{ liquido }] = await tx.select({ liquido: sql<string>`sum(${valorMod.valorLiquidoDaComissaoExpr()})` }).from(vendas).where(eq(vendas.id, venda))
    const estimativa = await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx)
    // 1500 − 1000 (bruto conciliado) + 970 (líquido conciliado): a parte de 500 ainda entra cheia na comissão.
    assert.equal(Number(liquido), 1470)
    // Só os 500 pendentes entram na estimativa, a 3%. Os 1000 conciliados não são descontados de novo.
    assert.deepEqual(estimativa, { desconto: 15, vendasPendentes: 1, semTaxa: [] })
    assert.equal(Number(liquido) - estimativa.desconto, 1455)
  })
})

test('link de pagamento: a estimativa usa a taxa de link do grupo e conta a venda', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    await tx.execute(sql`update configuracao_taxas_loja set taxas_link = '{"1": 0.05}' where loja_id = ${a.lojaId}`)
    const link = [{ tipo: 'link_pagamento', valor: 1000, parcelas: 1, operadora: 'mercadopago' }]
    await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, link, { valor: 1000 })
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 50, vendasPendentes: 1, semTaxa: [] })
  })
})

const mista = [
  { tipo: 'pix', valor: 500 },
  { tipo: 'cartao_credito', valor: 1000, parcelas: 1, operadora: 'stone' },
]

test('venda mista: o PIX do banco ligado à venda entra na cobertura, como na tela; o saldo MP cobre só o cartão', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, vendA, modeloId } = await semear(tx)
    const venda = await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, mista, { valor: 1500 })
    await semearPixRecebido(tx, a.grupoId, { valor: 500, vinculado: { venda, valorBruto: 500, custoPix: 0 } })
    await semearLinhaDaMaquininha(tx, a.grupoId, { valor: 500, alvo: { tipo: 'moto', id: venda }, tipo: 'saldo_mp' })
    // O PIX de 500 casa com o PIX do banco; o saldo MP de 500 cobre 500 dos 1.000 do cartão: pendente 500, a 3% = 15.
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 15, vendasPendentes: 1, semTaxa: [] })
  })
})

test('PIX de outra Conta ligado à venda não entra: sem o PIX do próprio grupo, o saldo MP vai para o PIX e o cartão fica pendente de 1.000', async () => {
  await emTransacaoDesfeita(async tx => {
    const { a, b, vendA, modeloId } = await semear(tx)
    const venda = await semearVendaMoto(tx, { lojaId: a.lojaId, usuarioId: vendA, modeloId, em: EM }, mista, { valor: 1500 })
    await semearLinhaDaMaquininha(tx, a.grupoId, { valor: 500, alvo: { tipo: 'moto', id: venda }, tipo: 'saldo_mp' })
    await semearPixRecebido(tx, b.grupoId, { valor: 500, vinculado: { venda, valorBruto: 500, custoPix: 0 } })
    // Se o PIX de B casasse, o cartão teria 500 coberto e a estimativa seria 15. Aqui é 1.000 pendente a 3% = 30.
    assert.deepEqual(await estimaMod.estimativaDoVendedor(a.grupoId, vendA, PERIODO, tx), { desconto: 30, vendasPendentes: 1, semTaxa: [] })
  })
})
