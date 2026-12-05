// Teste de banco da lista de Vendas com grupos visíveis (#473). O sócio de A com dois grupos vê as lojas, os pedidos,
// as vendas e as motos disponíveis dos dois; o sócio parcial vê só um; o admin_geral fica no grupo ativo (decisão do
// Luis, 02/12); a Conta B não entra em nada da Conta A.
// Dados gravados de verdade (as consultas leem o banco direto) e apagados no after. Os arquivos do test:db rodam em
// paralelo no mesmo banco: o prefixo e os CNPJs são deste teste.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearLoja, semearUsuario } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'
import { ordenado } from '@/test/ordenado'
import { PAPEIS_VENDE } from '@/lib/papeis-vende'
import { rotularLojasDosGrupos } from '@/lib/lojas-dos-grupos-visiveis'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// O grupo ativo do admin lê o cookie; fora de uma requisição, cookies() não existe.
const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

const P = 'VE473'

let db: typeof import('@/lib/db')['db']
let listarLojasDaVisao: typeof import('@/lib/grupo')['listarLojasDaVisao']
let listarTodosPedidos: typeof import('@/lib/queries/vendas')['listarTodosPedidos']
let listarVendas: typeof import('@/lib/queries/vendas')['listarVendas']
let listarMotosDisponiveisDasLojas: typeof import('@/lib/queries/motos')['listarMotosDisponiveisDasLojas']
let permitidasDaVisao: typeof import('@/lib/vendas-escopo')['permitidasDaVisao']
let lojaIdPadraoDaLista: typeof import('@/lib/vendas-escopo')['lojaIdPadraoDaLista']
let listarUsuariosDaVisao: typeof import('@/lib/usuarios-do-grupo')['listarUsuariosDaVisao']
let filtroDeLoja: typeof import('@/lib/lojas-dos-grupos-visiveis')['filtroDeLoja']
let listarMotosVendidasSemVenda: typeof import('@/lib/motos-vendidas-sem-venda')['listarMotosVendidasSemVenda']
let origensPorLojaDaVisao: typeof import('@/lib/queries/origens-venda')['origensPorLojaDaVisao']
let buscarOrigemParaValidar: typeof import('@/lib/queries/origens-venda')['buscarOrigemParaValidar']
let validarOrigemVenda: typeof import('@/lib/origem-venda')['validarOrigemVenda']
let origemBase: string, origemOutro: string

let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>
let adminGeralA: string
let vendedorA: string, vendedorB: string
let pedidoA1: string, pedidoA2: string, pedidoV1: string, pedidoV2: string, vendaA1: string, vendaA2: string, dispA1: string, dispA2: string
let pedidoB: string, dispB: string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarLojasDaVisao } = await import('@/lib/grupo'))
  ;({ listarTodosPedidos, listarVendas } = await import('@/lib/queries/vendas'))
  ;({ listarMotosDisponiveisDasLojas } = await import('@/lib/queries/motos'))
  ;({ permitidasDaVisao, lojaIdPadraoDaLista } = await import('@/lib/vendas-escopo'))
  ;({ listarUsuariosDaVisao } = await import('@/lib/usuarios-do-grupo'))
  ;({ filtroDeLoja } = await import('@/lib/lojas-dos-grupos-visiveis'))
  ;({ listarMotosVendidasSemVenda } = await import('@/lib/motos-vendidas-sem-venda'))
  ;({ origensPorLojaDaVisao, buscarOrigemParaValidar } = await import('@/lib/queries/origens-venda'))
  ;({ validarOrigemVenda } = await import('@/lib/origem-venda'))

  a = await semearContaComMotos(db, P, 'VA', '47300000000101', '47300000000202')
  b = await semearContaComMotos(db, P, 'VB', '47300000000303', '47300000000404')
  adminGeralA = await semearUsuario(db, a.base, { papel: 'admin_geral', rotulo: 'geral', comConta: true })
  vendedorA = await semearUsuario(db, a.base, { papel: 'vendedor', rotulo: 'vend', comConta: true })
  vendedorB = await semearUsuario(db, b.base, { papel: 'vendedor', rotulo: 'vend', comConta: true })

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

  // Uma origem por grupo do sócio: a loja do segundo grupo só pode usar a origem do segundo grupo.
  origemBase = await idDoInsert(db, sql`insert into origens_venda (grupo_id, nome) values (${a.base.grupoId}, 'Origem do grupo base') returning id`)
  origemOutro = await idDoInsert(db, sql`insert into origens_venda (grupo_id, nome) values (${a.outro.grupoId}, 'Origem do segundo grupo') returning id`)
})

after(async () => {
  const lojasSemeadas = [a.base.lojaId, a.outro.lojaId, b.base.lojaId, b.outro.lojaId]
  await db.execute(sql`delete from vendas where loja_id = any(${sql.param(lojasSemeadas)}::uuid[])`)
  await db.execute(sql`delete from pedidos_venda where loja_id = any(${sql.param(lojasSemeadas)}::uuid[])`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  // Origem de venda aponta para o grupo e para as vendas (FK origem_id): sai depois de vendas e pedidos deste teste.
  await db.execute(sql`delete from origens_venda where grupo_id in (select id from grupos where conta_id = any(${sql.param([a.base.contaId, b.base.contaId])}::uuid[]))`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  mocks.forEach(m => m.restore())
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('sócio de A com dois grupos vê as lojas dos dois; o sócio com um grupo só vê o dele; a Conta B não entra', async () => {
  const doSocio = await listarLojasDaVisao(a.socio, { incluirInativas: true })
  assert.deepEqual(ordenado(doSocio.map(l => l.id)), ordenado([a.base.lojaId, a.outro.lojaId]))
  // Com dois grupos, a tela põe o grupo no nome: o nome sai das linhas lidas do banco.
  assert.deepEqual(ordenado(rotularLojasDosGrupos(doSocio).map(l => l.nome)), ordenado(doSocio.map(l => `${l.nome} (${l.grupoNome})`)))
  assert.deepEqual((await listarLojasDaVisao(a.socioParcial, { incluirInativas: true })).map(l => l.id), [a.base.lojaId])
  assert.deepEqual(ordenado((await listarLojasDaVisao(b.socio, { incluirInativas: true })).map(l => l.id)), ordenado([b.base.lojaId, b.outro.lojaId]))
})

test('lista de vendas do sócio de A: pedidos, vendas e motos disponíveis dos dois grupos; nada da Conta B', async () => {
  const lojas = (await listarLojasDaVisao(a.socio, { incluirInativas: true })).map(l => l.id)
  assert.deepEqual(ordenado((await listarTodosPedidos(lojas)).map(p => p.id)), ordenado([pedidoA1, pedidoA2, pedidoV1, pedidoV2]))
  assert.deepEqual(ordenado((await listarVendas({ lojaId: lojas })).map(v => v.id)), ordenado([vendaA1, vendaA2]))
  assert.deepEqual(ordenado((await listarMotosDisponiveisDasLojas(a.base.contaId, lojas)).map(m => m.id)), ordenado([dispA1, dispA2]))
})

test('lista de vendas da Conta B: só as lojas dela; a moto e o pedido de A não aparecem', async () => {
  const lojasDeB = (await listarLojasDaVisao(b.socio, { incluirInativas: true })).map(l => l.id)
  assert.deepEqual((await listarMotosDisponiveisDasLojas(b.base.contaId, lojasDeB)).map(m => m.id), [dispB])
  assert.deepEqual((await listarTodosPedidos(lojasDeB)).map(p => p.id), [pedidoB])
})

test('listarMotosDisponiveisDasLojas: a Conta A não recebe moto disponível da loja da Conta B, mesmo com o id dela na lista', async () => {
  assert.deepEqual((await listarMotosDisponiveisDasLojas(a.base.contaId, [b.base.lojaId])).map(m => m.id), [])
  assert.deepEqual((await listarMotosDisponiveisDasLojas(b.base.contaId, [b.base.lojaId])).map(m => m.id), [dispB])
})

test('escopo da lista: aux_adm escolhe qualquer loja do próprio grupo (459, 02/12), sem a da Conta B; sócio vê as lojas dos grupos visíveis', async () => {
  const lojaIrma = await semearLoja(db, a.base.grupoId, `${P} loja irmã do aux`)
  try {
    const doAux = permitidasDaVisao(a.aux, await listarLojasDaVisao(a.aux, { incluirInativas: true }))
    assert.deepEqual(ordenado(doAux), ordenado([a.base.lojaId, lojaIrma]))
    assert.ok(!doAux.includes(b.base.lojaId), 'a loja da Conta B fica fora do escopo do aux de A')
    const doAuxB = permitidasDaVisao(b.aux, await listarLojasDaVisao(b.aux, { incluirInativas: true }))
    assert.deepEqual(doAuxB, [b.base.lojaId], 'o aux da Conta B não recebe a loja irmã da A')
    const doSocio = permitidasDaVisao(a.socio, await listarLojasDaVisao(a.socio, { incluirInativas: true }))
    assert.deepEqual(ordenado(doSocio), ordenado([a.base.lojaId, a.outro.lojaId, lojaIrma]))
  } finally {
    await db.execute(sql`delete from lojas where id = ${lojaIrma}`)
  }
})

test('aux_adm com grupo marcado (459): o escopo traz as lojas dos grupos visíveis, sem a da Conta B; sem URL, o padrão é a própria loja', async () => {
  const auxMarcado = { ...a.socio, papel: 'aux_adm', lojaId: a.base.lojaId }
  const lojas = await listarLojasDaVisao(auxMarcado, { incluirInativas: true })
  const permitidas = permitidasDaVisao(auxMarcado, lojas)
  assert.ok(permitidas.includes(a.base.lojaId) && permitidas.includes(a.outro.lojaId), 'as lojas dos dois grupos que ele vê')
  assert.ok(!permitidas.includes(b.base.lojaId), 'a loja da Conta B fica fora')
  assert.equal(lojaIdPadraoDaLista(auxMarcado), a.base.lojaId)
})

test('admin_geral da Conta A: lista de Vendas só com o grupo ativo; nenhuma loja, pedido, venda, moto nem vendedor da Conta B', async () => {
  const adminA = { id: adminGeralA, papel: 'admin_geral', lojaId: a.base.lojaId, gruposAcesso: [], contaId: a.base.contaId }
  const lojaIdsVisiveis = permitidasDaVisao(adminA, await listarLojasDaVisao(adminA, { incluirInativas: true }))
  assert.deepEqual(lojaIdsVisiveis, [a.base.lojaId])
  assert.deepEqual(ordenado((await listarTodosPedidos(lojaIdsVisiveis)).map(p => p.id)), ordenado([pedidoA1, pedidoV1]))
  assert.deepEqual((await listarVendas({ lojaId: lojaIdsVisiveis })).map(v => v.id), [vendaA1])
  assert.deepEqual((await listarMotosDisponiveisDasLojas(a.base.contaId, lojaIdsVisiveis)).map(m => m.id), [dispA1])
  // Vendedores com conta_id: a regra de pertencer ao grupo exige a Conta (ADR-0018).
  const vendedores = (await listarUsuariosDaVisao(adminA, { papeis: PAPEIS_VENDE })).map(u => u.id)
  assert.ok(vendedores.includes(vendedorA), 'vendedor de A do grupo ativo aparece')
  assert.ok(!vendedores.includes(vendedorB), 'vendedor da Conta B não aparece')
})

test('URL com loja da Conta B: o sócio de A cai na lista padrão; pedidos, vendas, motos e vendidas sem venda da loja B não voltam; a loja do segundo grupo continua valendo', async () => {
  const lojas = await listarLojasDaVisao(a.socio, { incluirInativas: true })
  const permitidas = permitidasDaVisao(a.socio, lojas)
  const { lojaIds } = filtroDeLoja(lojas, permitidas, [b.base.lojaId])
  assert.deepEqual(ordenado(lojaIds), ordenado(permitidas))
  // Com o id da loja B na URL, a lista de A: pedidos, vendas, motos e vendidas sem venda só de A.
  assert.deepEqual(ordenado((await listarTodosPedidos(lojaIds)).map(p => p.id)), ordenado([pedidoA1, pedidoA2, pedidoV1, pedidoV2]))
  assert.deepEqual(ordenado((await listarVendas({ lojaId: lojaIds })).map(v => v.id)), ordenado([vendaA1, vendaA2]))
  assert.deepEqual(ordenado((await listarMotosDisponiveisDasLojas(a.base.contaId, lojaIds)).map(m => m.id)), ordenado([dispA1, dispA2]))
  const vendidaSemVendaDeB = await b.novaMoto('SB', b.base.lojaId, 'vendida')
  assert.ok(!(await listarMotosVendidasSemVenda(a.base.contaId, lojaIds)).some(m => m.id === vendidaSemVendaDeB), 'moto vendida sem venda da loja B não volta')
  assert.deepEqual(filtroDeLoja(lojas, permitidas, [a.outro.lojaId]).lojaIds, [a.outro.lojaId])
})

test('loja de grupo que o sócio não vê (mesma Conta): a URL cai no padrão e as consultas não devolvem dado dessa loja', async () => {
  const lojas = await listarLojasDaVisao(a.socioParcial, { incluirInativas: true })
  const permitidas = permitidasDaVisao(a.socioParcial, lojas)
  const { lojaIds } = filtroDeLoja(lojas, permitidas, [a.outro.lojaId])
  assert.deepEqual(lojaIds, [a.base.lojaId])
  assert.deepEqual(ordenado((await listarTodosPedidos(lojaIds)).map(p => p.id)), ordenado([pedidoA1, pedidoV1]))
  assert.deepEqual((await listarVendas({ lojaId: lojaIds })).map(v => v.id), [vendaA1])
  assert.deepEqual((await listarMotosDisponiveisDasLojas(a.base.contaId, lojaIds)).map(m => m.id), [dispA1])
})

test('grupo liberado de outra Conta fora da lista: a URL com a loja dele cai no padrão e a moto dela não sai na consulta', async () => {
  // Liberado pela sessão (gruposLiberados da identidade), como na tela: a lista da tela não o soma.
  const comLiberado = { ...a.socio, gruposLiberados: [{ grupoId: b.base.grupoId, contaId: b.base.contaId }] }
  const lojas = await listarLojasDaVisao(comLiberado, { incluirInativas: true })
  assert.ok(!lojas.some(l => l.id === b.base.lojaId), 'a lista não traz a loja do grupo liberado')
  const permitidas = permitidasDaVisao(comLiberado, lojas)
  const { lojaIds } = filtroDeLoja(lojas, permitidas, [b.base.lojaId])
  assert.ok(!lojaIds.includes(b.base.lojaId), 'a URL não abre a loja do grupo liberado')
  assert.ok(!(await listarMotosDisponiveisDasLojas(a.base.contaId, lojaIds)).some(m => m.id === dispB), 'nenhuma moto da loja liberada volta')
})

test('contadores de pedidos e de vendidas sem venda seguem a loja escolhida na URL: só essa loja entra', async () => {
  const motoSemVenda = await a.novaMoto('S1', a.outro.lojaId, 'vendida')
  const lojas = await listarLojasDaVisao(a.socio, { incluirInativas: true })
  const permitidas = permitidasDaVisao(a.socio, lojas)
  const { lojaIds } = filtroDeLoja(lojas, permitidas, [a.outro.lojaId])
  assert.deepEqual(ordenado((await listarTodosPedidos(lojaIds)).map(p => p.id)), ordenado([pedidoA2, pedidoV2]))
  assert.deepEqual((await listarMotosVendidasSemVenda(a.base.contaId, lojaIds)).map(m => m.id), [motoSemVenda])
})

test('origens: cada loja da lista recebe o catálogo do grupo dela; a regra da gravação aceita a origem do grupo da loja e recusa a do outro', async () => {
  const lojas = await listarLojasDaVisao(a.socio, { incluirInativas: true })
  const porLoja = await origensPorLojaDaVisao(lojas, a.base.contaId)
  assert.deepEqual(porLoja[a.base.lojaId].map(o => o.id), [origemBase])
  assert.deepEqual(porLoja[a.outro.lojaId].map(o => o.id), [origemOutro])
  // A regra da gravação (grupo da loja da moto) aceita a origem entregue à loja do segundo grupo e recusa a do primeiro.
  // Não executa a action de efetivar inteira.
  const aceita = validarOrigemVenda(await buscarOrigemParaValidar(porLoja[a.outro.lojaId][0].id, a.base.contaId), null, a.outro.grupoId)
  const recusada = validarOrigemVenda(await buscarOrigemParaValidar(origemBase, a.base.contaId), null, a.outro.grupoId)
  assert.equal(aceita.ok, true)
  assert.equal(recusada.ok, false)
})

test('origens: o catálogo do grupo da Conta B não aparece na lista da Conta A, mesmo com o grupo na visão', async () => {
  const origemDaContaB = await idDoInsert(db, sql`insert into origens_venda (grupo_id, nome) values (${b.base.grupoId}, 'Origem da Conta B (catálogo)') returning id`)
  try {
    const deOutraConta = await origensPorLojaDaVisao([{ id: a.base.lojaId, grupoId: b.base.grupoId }], a.base.contaId)
    assert.deepEqual(deOutraConta[a.base.lojaId] ?? [], [], 'a consulta da Conta A não lê o catálogo do grupo da B')
    const doMesmoGrupo = await origensPorLojaDaVisao([{ id: a.base.lojaId, grupoId: a.base.grupoId }], a.base.contaId)
    assert.deepEqual(doMesmoGrupo[a.base.lojaId].map(o => o.id), [origemBase], 'controle: o catálogo do grupo da própria Conta entra')
  } finally {
    await db.execute(sql`delete from origens_venda where id = ${origemDaContaB}`)
  }
})
