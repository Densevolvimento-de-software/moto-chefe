// Teste de banco da lista de Vendas com grupos visíveis (#473). O sócio de A com dois grupos vê as lojas, os pedidos,
// as vendas e as motos disponíveis dos dois; o sócio parcial vê só um; a Conta B não entra em nada da Conta A.
// Dados gravados de verdade (as consultas leem o banco direto) e apagados no after. Os arquivos do test:db rodam em
// paralelo no mesmo banco: o prefixo e os CNPJs são deste teste.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'VE473'
const ordenado = (ids: string[]) => [...ids].sort()

let db: typeof import('@/lib/db')['db']
let listarLojaIdsDosGruposVisiveis: typeof import('@/lib/grupo')['listarLojaIdsDosGruposVisiveis']
let listarTodosPedidos: typeof import('@/lib/queries/vendas')['listarTodosPedidos']
let listarVendas: typeof import('@/lib/queries/vendas')['listarVendas']
let listarMotosDisponiveisDasLojas: typeof import('@/lib/queries/motos')['listarMotosDisponiveisDasLojas']
let escopoDeLojasVisiveis: typeof import('@/lib/vendas-escopo')['escopoDeLojasVisiveis']

let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>
let pedidoA1: string, pedidoA2: string, pedidoV1: string, pedidoV2: string, vendaA1: string, vendaA2: string, dispA1: string, dispA2: string
let pedidoB: string, dispB: string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarLojaIdsDosGruposVisiveis } = await import('@/lib/grupo'))
  ;({ listarTodosPedidos, listarVendas } = await import('@/lib/queries/vendas'))
  ;({ listarMotosDisponiveisDasLojas } = await import('@/lib/queries/motos'))
  ;({ escopoDeLojasVisiveis } = await import('@/lib/vendas-escopo'))

  a = await semearContaComMotos(db, P, 'VA', '47300000000101', '47300000000202')
  b = await semearContaComMotos(db, P, 'VB', '47300000000303', '47300000000404')

  const pedido = (motoId: string, lojaId: string, vendedorId: string) =>
    idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${lojaId}, ${vendedorId}) returning id`)
  const venda = (motoId: string, lojaId: string, vendedorId: string, pedidoId: string) =>
    idDoInsert(db, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento)
      values (${pedidoId}, ${motoId}, ${lojaId}, ${vendedorId}, ${vendedorId}, 'Cliente sintético', '52998224725', 1000, 'pix') returning id`)

  // Grupo base e segundo grupo de A: uma moto à venda e uma venda em cada um.
  dispA1 = await a.novaMoto('D1', a.base.lojaId)
  dispA2 = await a.novaMoto('D2', a.outro.lojaId)
  pedidoA1 = await pedido(dispA1, a.base.lojaId, a.auxId)
  pedidoA2 = await pedido(dispA2, a.outro.lojaId, a.auxId)
  const motoVendidaA1 = await a.novaMoto('V1', a.base.lojaId, 'vendida')
  const motoVendidaA2 = await a.novaMoto('V2', a.outro.lojaId, 'vendida')
  pedidoV1 = await pedido(motoVendidaA1, a.base.lojaId, a.auxId)
  pedidoV2 = await pedido(motoVendidaA2, a.outro.lojaId, a.auxId)
  vendaA1 = await venda(motoVendidaA1, a.base.lojaId, a.auxId, pedidoV1)
  vendaA2 = await venda(motoVendidaA2, a.outro.lojaId, a.auxId, pedidoV2)

  // Conta B: uma moto à venda e um pedido, para conferir que nada dela aparece para A.
  dispB = await b.novaMoto('D1', b.base.lojaId)
  pedidoB = await pedido(dispB, b.base.lojaId, b.auxId)
})

after(async () => {
  const lojasSemeadas = [a.base.lojaId, a.outro.lojaId, b.base.lojaId, b.outro.lojaId]
  await db.execute(sql`delete from vendas where loja_id = any(${sql.param(lojasSemeadas)}::uuid[])`)
  await db.execute(sql`delete from pedidos_venda where loja_id = any(${sql.param(lojasSemeadas)}::uuid[])`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('sócio de A com dois grupos vê as lojas dos dois; o sócio com um grupo só vê o dele; a Conta B não entra', async () => {
  assert.deepEqual(ordenado(await listarLojaIdsDosGruposVisiveis(a.socio)), ordenado([a.base.lojaId, a.outro.lojaId]))
  assert.deepEqual(await listarLojaIdsDosGruposVisiveis(a.socioParcial), [a.base.lojaId])
  assert.deepEqual(ordenado(await listarLojaIdsDosGruposVisiveis(b.socio)), ordenado([b.base.lojaId, b.outro.lojaId]))
})

test('lista de vendas do sócio de A: pedidos, vendas e motos disponíveis dos dois grupos; nada da Conta B', async () => {
  const lojas = await listarLojaIdsDosGruposVisiveis(a.socio)
  assert.deepEqual(ordenado((await listarTodosPedidos(lojas)).map(p => p.id)), ordenado([pedidoA1, pedidoA2, pedidoV1, pedidoV2]))
  assert.deepEqual(ordenado((await listarVendas({ lojaId: lojas })).map(v => v.id)), ordenado([vendaA1, vendaA2]))
  assert.deepEqual(ordenado((await listarMotosDisponiveisDasLojas(lojas)).map(m => m.id)), ordenado([dispA1, dispA2]))
})

test('lista de vendas da Conta B: só as lojas dela; a moto e o pedido de A não aparecem', async () => {
  const lojasDeB = await listarLojaIdsDosGruposVisiveis(b.socio)
  assert.deepEqual((await listarMotosDisponiveisDasLojas(lojasDeB)).map(m => m.id), [dispB])
  assert.deepEqual((await listarTodosPedidos(lojasDeB)).map(p => p.id), [pedidoB])
})

test('escopo da lista: aux_adm vê só a própria loja (#505); sócio vê as lojas dos grupos visíveis', async () => {
  const doAux = await escopoDeLojasVisiveis(a.aux)
  assert.deepEqual(doAux.permitidas, [a.base.lojaId])
  assert.deepEqual(doAux.lojaIdsVisiveis, [])
  const doSocio = await escopoDeLojasVisiveis(a.socio)
  assert.deepEqual(ordenado(doSocio.permitidas), ordenado([a.base.lojaId, a.outro.lojaId]))
})
