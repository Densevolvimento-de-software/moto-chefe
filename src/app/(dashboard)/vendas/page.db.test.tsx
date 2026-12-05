// Teste de banco da tela de Vendas (#473): os contadores (pedidos pendentes e vendidas sem venda) seguem a loja
// escolhida na URL (spec #463, "os números da tela seguem a loja escolhida"), e o diálogo Criar pedido segue o
// grupo ativo (spec #463, "Escopo de ações: nenhuma mudança"). A sessão e o cookie são a fronteira simulada; as
// consultas e a página rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearGrupo, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'
import { paginaPorConta, propsDe } from '@/test/pagina-por-conta'
import { ordenado } from '@/test/ordenado'

// A venda e o pedido chamam revalidatePath, que só existe numa requisição do Next.
mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })

const P = 'VPG473'

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']
// Importado no before: o componente puxa @/lib/db, que só pode subir depois de DATABASE_URL ser o banco de teste.
let CriarPedidoDialog: typeof import('./components/criar-pedido-dialog')['CriarPedidoDialog']
let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>
let c: Base
let socioC: string
let dispBase: string
let dispOutro: string
let grupoSemLoja: string
let VendasFiltros: typeof import('./components/vendas-filtros')['VendasFiltros']
let PedidoCard: typeof import('./components/pedido-card')['PedidoCard']
let VendasTable: typeof import('./components/vendas-table')['VendasTable']
let criarPedidoVendaAction: typeof import('./actions')['criarPedidoVendaAction']
let efetivarVendaAction: typeof import('./actions')['efetivarVendaAction']
let execRows: Db['execRows']

// Registrada antes do paginaPorConta: os `after` rodam na ordem de registro, e o paginaPorConta encerra o pool.
// Pedidos e motos saem antes das Contas, porque o vendedor do pedido é um usuário da Conta.
after(async () => {
  const lojas = [a.base.lojaId, a.outro.lojaId, b.base.lojaId, b.outro.lojaId]
  await db.execute(sql`delete from pedidos_venda where loja_id = any(${sql.param(lojas)}::uuid[])`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId, c.contaId], prefixo: P })
})

const pagina = paginaPorConta(P)

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  ;({ CriarPedidoDialog } = await import('./components/criar-pedido-dialog'))
  ;({ VendasFiltros } = await import('./components/vendas-filtros'))
  ;({ PedidoCard } = await import('./components/pedido-card'))
  ;({ VendasTable } = await import('./components/vendas-table'))
  ;({ criarPedidoVendaAction, efetivarVendaAction } = await import('./actions'))
  a = await semearContaComMotos(db, P, 'PA', '47300000000505', '47300000000606')
  b = await semearContaComMotos(db, P, 'PB', '47300000000707', '47300000000808')

  // Um pedido pendente e uma moto vendida sem venda em cada loja de A; um pedido e uma vendida sem venda em B.
  // A moto do pedido fica reservada (como no fluxo real): só as disponíveis entram no diálogo Criar pedido.
  const pedido = (motoId: string, lojaId: string) =>
    idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${lojaId}, ${a.auxId}) returning id`)
  await pedido(await a.novaMoto('PB', a.base.lojaId, 'reservada'), a.base.lojaId)
  await pedido(await a.novaMoto('PO', a.outro.lojaId, 'reservada'), a.outro.lojaId)
  await a.novaMoto('VB', a.base.lojaId, 'vendida')
  await a.novaMoto('VO', a.outro.lojaId, 'vendida')
  await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${await b.novaMoto('PX', b.base.lojaId, 'reservada')}, ${b.base.lojaId}, ${b.auxId}) returning id`)
  await b.novaMoto('VX', b.base.lojaId, 'vendida')

  // Motos disponíveis: uma no grupo ativo de A (a loja base) e uma no outro grupo de A.
  dispBase = await a.novaMoto('DB', a.base.lojaId)
  dispOutro = await a.novaMoto('DO', a.outro.lojaId)

  // Conta C com um grupo que não tem nenhuma loja: o sócio entra nele e o diálogo não tem o que listar.
  c = await semearContaBase(db, { prefixo: P, nome: 'PC', cnpj: '47300000000909' })
  await db.execute(sql`delete from lojas where grupo_id = ${c.grupoId}`)
  socioC = await semearUsuario(db, c, { papel: 'admin_socio', rotulo: 'socioC', semLoja: true, comGrupo: true })
  // Terceiro grupo de A, sem loja (semearGrupo cria uma; ela sai): o sócio o tem como grupo ativo, ao lado do grupo com loja.
  const semLoja = await semearGrupo(db, a.base.contaId, { prefixo: P, nome: 'PA3', cnpj: '47300000001212' })
  await db.execute(sql`delete from lojas where grupo_id = ${semLoja.grupoId}`)
  grupoSemLoja = semLoja.grupoId
})

// Sócio de A com os dois grupos da Conta A (o mesmo papel de quem vê os dois grupos).
const socioDeA = () => ({
  id: a.socio.id, nome: 'Sócio', email: 'socio@teste.invalid', papel: 'admin_socio', lojaId: null,
  contaId: a.base.contaId, gruposAcesso: [a.base.grupoId, a.outro.grupoId], gruposAprovacao: [],
})

const html = (params: Record<string, string>) => pagina.renderizarSessao(() => Pagina({ searchParams: Promise.resolve(params) }))
const arvore = () => pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({}) }))

// Nome da loja com o grupo, como a tela mostra quando a Conta tem dois grupos; os nomes saem do banco.
async function nomesComGrupo(lojaIds: string[]): Promise<string[]> {
  const linhas = await execRows(sql`select l.nome as loja, g.nome as grupo from lojas l join grupos g on g.id = l.grupo_id where l.id = any(${sql.param(lojaIds)}::uuid[])`)
  return linhas.map((l: { loja: string; grupo: string }) => `${l.loja} (${l.grupo})`)
}

test('sem loja na URL: os contadores de pedidos pendentes e de vendidas sem venda contam as lojas dos dois grupos', async () => {
  pagina.entrar(socioDeA())
  const pagHtml = await html({})
  assert.ok(pagHtml.includes('Pedidos Pendentes (2)'), 'dois pedidos pendentes, um de cada grupo')
  assert.ok(pagHtml.includes('Marcadas como vendida sem venda registrada (2)'), 'duas motos vendidas sem venda, uma de cada grupo')
})

test('loja do segundo grupo na URL: os contadores contam só essa loja', async () => {
  pagina.entrar(socioDeA())
  const pagHtml = await html({ loja: a.outro.lojaId })
  assert.ok(pagHtml.includes('Pedidos Pendentes (1)'), 'o pedido da loja escolhida, não o do outro grupo')
  assert.ok(pagHtml.includes('Marcadas como vendida sem venda registrada (1)'), 'a moto da loja escolhida, não a do outro grupo')
})

test('loja de outra Conta na URL: cai no padrão de A; a moto vendida sem venda e o pedido da Conta B não entram nos contadores', async () => {
  pagina.entrar(socioDeA())
  const pagHtml = await html({ loja: b.base.lojaId })
  assert.ok(pagHtml.includes('Pedidos Pendentes (2)'), 'padrão da Conta A, sem o pedido da loja de B')
  assert.ok(pagHtml.includes('Marcadas como vendida sem venda registrada (2)'), 'padrão da Conta A, sem a moto vendida sem venda da loja de B')
  assert.ok(!pagHtml.includes('Pedidos Pendentes (3)'))
})

test('Criar pedido, sócio com dois grupos e grupo ativo A: o diálogo lista só as motos do grupo ativo', async () => {
  // Moto disponível da Conta B no banco: se a lista do sócio de A a trouxesse, o deepEqual abaixo falharia.
  await b.novaMoto('DX', b.base.lojaId)
  pagina.entrar(socioDeA(), a.base.grupoId)
  const dialogo = propsDe(await arvore(), CriarPedidoDialog)
  assert.ok(dialogo, 'o diálogo Criar pedido está na página')
  const ids = (dialogo.motos as { id: string }[]).map(m => m.id)
  assert.deepEqual(ordenado(ids), ordenado([dispBase]), 'só a moto do grupo ativo; a do outro grupo de A e a disponível da Conta B ficam de fora')
})

test('Criar pedido, admin com o grupo ativo sem loja e o outro grupo com loja: o diálogo fica vazio, sem as motos do outro grupo', async () => {
  pagina.entrar({ ...socioDeA(), gruposAcesso: [grupoSemLoja, a.outro.grupoId] }, grupoSemLoja)
  const dialogo = propsDe(await arvore(), CriarPedidoDialog)
  assert.ok(dialogo, 'o diálogo Criar pedido está na página')
  assert.deepEqual(dialogo.motos, [], 'a moto do outro grupo com loja (dispOutro) não entra')
})

test('filtro de loja: as opções levam o grupo no nome quando a Conta tem dois grupos', async () => {
  pagina.entrar(socioDeA(), a.base.grupoId)
  const filtro = propsDe(await arvore(), VendasFiltros)
  assert.ok(filtro, 'o filtro de vendas está na página')
  const nomes = (filtro.lojas as { nome: string }[]).map(l => l.nome)
  assert.deepEqual(ordenado(nomes), ordenado(await nomesComGrupo([a.base.lojaId, a.outro.lojaId])))
})

test('grupo ativo sem nenhuma loja: a página abre e o diálogo Criar pedido fica sem motos', async () => {
  pagina.entrar({ id: socioC, nome: 'Sócio C', email: `socio-c-${randomUUID()}@teste.invalid`, papel: 'admin_socio', lojaId: null, contaId: c.contaId, gruposAcesso: [c.grupoId], gruposAprovacao: [] }, c.grupoId)
  const dialogo = propsDe(await arvore(), CriarPedidoDialog)
  assert.ok(dialogo, 'o diálogo Criar pedido está na página, sem erro de consulta')
  assert.deepEqual(dialogo.motos, [])
})

// aux_adm com uma loja irmã no grupo: sem URL, o chip e o diálogo são da própria loja; a loja irmã só entra pela URL (459).
const auxDeA = () => ({
  id: a.aux.id, nome: 'Aux', email: 'aux@teste.invalid', papel: 'aux_adm', lojaId: a.base.lojaId,
  contaId: a.base.contaId, gruposAcesso: [], gruposAprovacao: [],
})

test('aux_adm sem URL: o chip e o diálogo Criar pedido são da própria loja, mesmo com a loja irmã do grupo com moto disponível', async () => {
  const lojaIrma = await semearLoja(db, a.base.grupoId, `${P} loja irmã do aux`)
  const motoIrma = await a.novaMoto('IRMA', lojaIrma)
  pagina.entrar(auxDeA(), a.base.grupoId)
  const filtro = propsDe(await arvore(), VendasFiltros)
  assert.equal(filtro?.lojaIdDefault, a.base.lojaId, 'o padrão do chip é a própria loja')
  const dialogo = propsDe(await arvore(), CriarPedidoDialog)
  const ids = (dialogo?.motos as { id: string }[]).map(m => m.id)
  assert.ok(!ids.includes(motoIrma), 'a moto da loja irmã não entra no diálogo do aux')
  assert.ok(ids.includes(dispBase), 'controle: a moto da própria loja entra no diálogo')
})

test('aux_adm com a loja irmã na URL: o chip recebe a irmã como escolha, e o diálogo fica na própria loja', async () => {
  const lojaIrma = await semearLoja(db, a.base.grupoId, `${P} loja irmã do aux 2`)
  const motoIrma = await a.novaMoto('IRMA2', lojaIrma)
  pagina.entrar(auxDeA(), a.base.grupoId)
  const comUrl = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({ loja: lojaIrma }) }))
  const filtro = propsDe(comUrl, VendasFiltros)
  assert.deepEqual(filtro?.lojasEscolhidas, [lojaIrma], 'a escolha da URL vale no chip')
  const dialogo = propsDe(comUrl, CriarPedidoDialog)
  const ids = (dialogo?.motos as { id: string }[]).map(m => m.id)
  assert.ok(!ids.includes(motoIrma), 'o diálogo do aux não oferece moto de outra loja')
  assert.ok(ids.includes(dispBase), 'controle: a moto da própria loja continua no diálogo')
})

test('aux_adm: "Todas as lojas" no chip; sem URL a escolha fica vazia (padrão da própria loja); com "todas", a escolha vira "todas"', async () => {
  pagina.entrar(auxDeA(), a.base.grupoId)
  const semUrl = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({}) }))
  assert.equal(propsDe(semUrl, VendasFiltros)?.comTodasAsLojas, true)
  assert.deepEqual(propsDe(semUrl, VendasFiltros)?.lojasEscolhidas, [])
  const comTodas = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({ loja: 'todas' }) }))
  assert.deepEqual(propsDe(comTodas, VendasFiltros)?.lojasEscolhidas, ['todas'])
})

test('aux_adm com grupo marcado (459): o chip lista as lojas dos dois grupos; sem URL o padrão é a própria loja; a loja da Conta B fica de fora', async () => {
  pagina.entrar({ ...auxDeA(), gruposAcesso: [a.base.grupoId, a.outro.grupoId] }, a.base.grupoId)
  const arvore = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({}) }))
  const filtro = propsDe(arvore, VendasFiltros)
  const ids = (filtro?.lojas as { id: string }[]).map(l => l.id)
  assert.ok(ids.includes(a.base.lojaId) && ids.includes(a.outro.lojaId), 'as lojas dos dois grupos que ele vê')
  assert.ok(!ids.includes(b.base.lojaId), 'a loja da Conta B fica fora')
  assert.equal(filtro?.lojaIdDefault, a.base.lojaId, 'padrão: a própria loja; ampliar é escolha no chip')
})

// Todos os elementos de um tipo na árvore da página (propsDe devolve só o primeiro).
function todosDe(no: unknown, componente: unknown, achados: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (!no || typeof no !== 'object') return achados
  if (Array.isArray(no)) {
    for (const filho of no) todosDe(filho, componente, achados)
    return achados
  }
  const elemento = no as { type?: unknown; props?: { children?: unknown } & Record<string, unknown> }
  if (elemento.type === componente && elemento.props) achados.push(elemento.props)
  return todosDe(elemento.props?.children, componente, achados)
}

// Venda efetivada de uma moto vendida: o pedido efetivado e a venda ligada a ele.
async function vendaEfetivada(motoId: string, lojaId: string): Promise<{ pedidoId: string; vendaId: string }> {
  const pedidoId = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status) values (${motoId}, ${lojaId}, ${a.auxId}, 'efetivado') returning id`)
  const vendaId = await idDoInsert(db, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, status_conciliacao, data_venda)
    values (${pedidoId}, ${motoId}, ${lojaId}, ${a.auxId}, ${a.auxId}, 'Cliente do chip', '52998224725', 1000, 'pix', 'pendente', now()) returning id`)
  return { pedidoId, vendaId }
}

test('aux_adm com a loja irmã do grupo: pedido e venda dela entram na lista só pela escolha do chip; o Editar não vale para ela', async () => {
  const lojaIrma = await semearLoja(db, a.base.grupoId, `${P} loja irmã da lista do chip`)
  const motoPedido = await a.novaMoto('PIC', lojaIrma, 'reservada')
  const pedidoIrma = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoPedido}, ${lojaIrma}, ${a.auxId}) returning id`)
  const motoVendaIrma = await a.novaMoto('VIC', lojaIrma, 'vendida')
  const motoVendaPropria = await a.novaMoto('VPC', a.base.lojaId, 'vendida')
  const vendaIrma = await vendaEfetivada(motoVendaIrma, lojaIrma)
  const vendaPropria = await vendaEfetivada(motoVendaPropria, a.base.lojaId)
  const motoPedidoPropria = await a.novaMoto('PIP', a.base.lojaId, 'reservada')
  const pedidoPropria = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoPedidoPropria}, ${a.base.lojaId}, ${a.auxId}) returning id`)
  try {
    pagina.entrar(auxDeA(), a.base.grupoId)
    const semUrl = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({}) }))
    const todas = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({ loja: 'todas' }) }))
    const daIrma = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({ loja: lojaIrma }) }))
    const pedidos = (arvore: unknown) => todosDe(arvore, PedidoCard).map(p => (p.pedido as { id: string }).id)
    const vendas = (arvore: unknown) => ((propsDe(arvore, VendasTable)?.vendas ?? []) as { id: string }[]).map(v => v.id)

    assert.ok(pedidos(semUrl).includes(pedidoPropria), 'controle: sem URL, o pedido da própria loja entra')
    assert.ok(vendas(semUrl).includes(vendaPropria.vendaId), 'controle: sem URL, a venda da própria loja entra')
    assert.ok(!pedidos(semUrl).includes(pedidoIrma), 'sem URL, o pedido da loja irmã não entra')
    assert.ok(!vendas(semUrl).includes(vendaIrma.vendaId), 'sem URL, a venda da loja irmã não entra')
    assert.ok(pedidos(todas).includes(pedidoIrma), 'com "todas", o pedido da loja irmã entra')
    assert.ok(vendas(todas).includes(vendaIrma.vendaId), 'com "todas", a venda da loja irmã entra')
    assert.ok(pedidos(daIrma).includes(pedidoIrma), 'com a loja irmã escolhida, o pedido dela entra')
    assert.ok(vendas(daIrma).includes(vendaIrma.vendaId), 'com a loja irmã escolhida, a venda dela entra')
    assert.ok(!vendas(daIrma).includes(vendaPropria.vendaId), 'com a loja irmã escolhida, a venda da própria loja fica de fora')

    const editaveis = propsDe(todas, VendasTable)?.lojasEditaveis as Set<string>
    assert.equal(editaveis.has(a.base.lojaId), true, 'controle: o Editar vale para a venda da própria loja')
    assert.equal(editaveis.has(lojaIrma), false, 'o Editar não vale para a venda da loja irmã do aux')
  } finally {
    await db.execute(sql`delete from vendas where id = any(${sql.param([vendaIrma.vendaId, vendaPropria.vendaId])}::uuid[])`)
    await db.execute(sql`delete from pedidos_venda where id = any(${sql.param([pedidoIrma, pedidoPropria, vendaIrma.pedidoId, vendaPropria.pedidoId])}::uuid[])`)
    await db.execute(sql`delete from motos where id = any(${sql.param([motoPedido, motoPedidoPropria, motoVendaIrma, motoVendaPropria])}::uuid[])`)
    await db.execute(sql`delete from lojas where id = ${lojaIrma}`)
  }
})

test('aux_adm: criar pedido com moto da loja irmã é recusado pelo servidor e nada é gravado; com moto da própria loja, grava', async () => {
  const lojaIrma = await semearLoja(db, a.base.grupoId, `${P} loja irmã da recusa de pedido`)
  const motoIrma = await a.novaMoto('PRI', lojaIrma)
  const motoPropria = await a.novaMoto('PRP', a.base.lojaId)
  pagina.entrar(auxDeA(), a.base.grupoId)
  try {
    assert.deepEqual(await criarPedidoVendaAction(motoIrma), { ok: false, erro: 'Moto não encontrada' })
    assert.deepEqual(await execRows(sql`select id from pedidos_venda where moto_id = ${motoIrma}`), [])
    assert.equal((await criarPedidoVendaAction(motoPropria)).ok, true, 'controle: a moto da própria loja vira pedido')
  } finally {
    await db.execute(sql`delete from pedidos_venda where moto_id = any(${sql.param([motoIrma, motoPropria])}::uuid[])`)
    await db.execute(sql`delete from historico_estoque where moto_id = any(${sql.param([motoIrma, motoPropria])}::uuid[])`)
    await db.execute(sql`delete from motos where id = any(${sql.param([motoIrma, motoPropria])}::uuid[])`)
    await db.execute(sql`delete from lojas where id = ${lojaIrma}`)
  }
})

test('aux_adm: efetivar pedido com origem de outro grupo, ou de outra Conta, é recusado sem gravar venda; a de outra Conta tem a mesma resposta de id inexistente', async () => {
  const moto = await a.novaMoto('PEF', a.base.lojaId, 'reservada')
  const pedido = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto}, ${a.base.lojaId}, ${a.auxId}) returning id`)
  const origemDoOutroGrupo = await idDoInsert(db, sql`insert into origens_venda (grupo_id, nome) values (${a.outro.grupoId}, 'Origem do grupo irmão (efetivar)') returning id`)
  const origemDaContaB = await idDoInsert(db, sql`insert into origens_venda (grupo_id, nome) values (${b.base.grupoId}, 'Origem da Conta B (efetivar)') returning id`)
  const efetivar = (origemId: string) => efetivarVendaAction(pedido, 'Cliente de teste', '52998224725', '1000', 'dinheiro', undefined, origemId)
  pagina.entrar(auxDeA(), a.base.grupoId)
  try {
    assert.deepEqual(await efetivar(origemDoOutroGrupo), { ok: false, erro: 'Essa origem não pertence ao grupo da loja da moto.' })
    const deOutraConta = await efetivar(origemDaContaB)
    assert.deepEqual(deOutraConta, { ok: false, erro: 'Informe por onde o cliente chegou.' })
    assert.deepEqual(deOutraConta, await efetivar(randomUUID()), 'origem de outra Conta tem a mesma resposta de id inexistente')
    assert.deepEqual(await execRows(sql`select id from vendas where moto_id = ${moto}`), [])
    assert.deepEqual(await execRows(sql`select id from pedidos_venda where id = ${pedido}`), [{ id: pedido }])
  } finally {
    await db.execute(sql`delete from pedidos_venda where id = ${pedido}`)
    await db.execute(sql`delete from historico_estoque where moto_id = ${moto}`)
    await db.execute(sql`delete from motos where id = ${moto}`)
    await db.execute(sql`delete from origens_venda where id = any(${sql.param([origemDoOutroGrupo, origemDaContaB])}::uuid[])`)
  }
})

test('"Todas as lojas" não traz loja inativa: nem pedido dela; a inativa escolhida na URL também cai em "Todas"', async () => {
  const lojaFechada = await semearLoja(db, a.base.grupoId, `${P} loja inativa do Todas`)
  const motoFechada = await a.novaMoto('PIF', lojaFechada, 'reservada')
  const pedidoFechada = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoFechada}, ${lojaFechada}, ${a.auxId}) returning id`)
  const motoControle = await a.novaMoto('PIC', a.base.lojaId, 'reservada')
  const pedidoControle = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoControle}, ${a.base.lojaId}, ${a.auxId}) returning id`)
  await db.execute(sql`update lojas set ativa = false where id = ${lojaFechada}`)
  pagina.entrar(socioDeA(), a.base.grupoId)
  try {
    const semUrl = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({}) }))
    const daFechada = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({ loja: lojaFechada }) }))
    const pedidos = (arvore: unknown) => todosDe(arvore, PedidoCard).map(p => (p.pedido as { id: string }).id)

    assert.ok(pedidos(semUrl).includes(pedidoControle), 'controle: a loja ativa entra em "Todas as lojas"')
    assert.ok(!pedidos(semUrl).includes(pedidoFechada), 'sem URL, "Todas as lojas" deixa a loja inativa de fora')
    assert.ok(!pedidos(daFechada).includes(pedidoFechada), 'loja inativa na URL cai em "Todas as lojas": o pedido dela fica de fora')
    assert.ok(pedidos(daFechada).includes(pedidoControle), 'loja inativa na URL cai em "Todas as lojas": a ativa continua dentro')
  } finally {
    await db.execute(sql`delete from pedidos_venda where id = any(${sql.param([pedidoFechada, pedidoControle])}::uuid[])`)
    await db.execute(sql`delete from historico_estoque where moto_id = any(${sql.param([motoFechada, motoControle])}::uuid[])`)
    await db.execute(sql`delete from motos where id = any(${sql.param([motoFechada, motoControle])}::uuid[])`)
    await db.execute(sql`delete from lojas where id = ${lojaFechada}`)
  }
})

test('aux_adm com "todas" na URL: a loja inativa do grupo fica de fora da lista; a própria loja entra', async () => {
  const lojaFechada = await semearLoja(db, a.base.grupoId, `${P} loja inativa do aux com todas`)
  const motoFechada = await a.novaMoto('PAT', lojaFechada, 'reservada')
  const pedidoFechada = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoFechada}, ${lojaFechada}, ${a.auxId}) returning id`)
  const motoControle = await a.novaMoto('PAK', a.base.lojaId, 'reservada')
  const pedidoControle = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoControle}, ${a.base.lojaId}, ${a.auxId}) returning id`)
  await db.execute(sql`update lojas set ativa = false where id = ${lojaFechada}`)
  pagina.entrar(auxDeA(), a.base.grupoId)
  try {
    const comTodas = await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({ loja: 'todas' }) }))
    const pedidos = todosDe(comTodas, PedidoCard).map(p => (p.pedido as { id: string }).id)
    assert.ok(pedidos.includes(pedidoControle), 'controle: a própria loja entra em "todas"')
    assert.ok(!pedidos.includes(pedidoFechada), '"todas" do aux deixa a loja inativa de fora')
  } finally {
    await db.execute(sql`delete from pedidos_venda where id = any(${sql.param([pedidoFechada, pedidoControle])}::uuid[])`)
    await db.execute(sql`delete from historico_estoque where moto_id = any(${sql.param([motoFechada, motoControle])}::uuid[])`)
    await db.execute(sql`delete from motos where id = any(${sql.param([motoFechada, motoControle])}::uuid[])`)
    await db.execute(sql`delete from lojas where id = ${lojaFechada}`)
  }
})

test('aux_adm com a própria loja inativa: o padrão do chip é ela, com o nome da loja (não o id)', async () => {
  const lojaPropria = await semearLoja(db, a.base.grupoId, `${P} loja própria fechada do aux`)
  const auxFechado = await semearUsuario(db, { ...a.base, lojaId: lojaPropria }, { papel: 'aux_adm', rotulo: 'auxFechado', comConta: true })
  await db.execute(sql`update lojas set ativa = false where id = ${lojaPropria}`)
  pagina.entrar({
    id: auxFechado, nome: 'Aux fechado', email: `aux-fechado-${auxFechado}@teste.invalid`, papel: 'aux_adm',
    lojaId: lojaPropria, contaId: a.base.contaId, gruposAcesso: [], gruposAprovacao: [],
  }, a.base.grupoId)
  try {
    const filtro = propsDe(await pagina.arvoreDe(() => Pagina({ searchParams: Promise.resolve({}) })), VendasFiltros)
    assert.equal(filtro?.lojaIdDefault, lojaPropria, 'o padrão é a própria loja, mesmo inativa')
    const opcao = (filtro?.lojas as { id: string; nome: string }[]).find(l => l.id === lojaPropria)
    assert.equal(opcao?.nome, `${P} loja própria fechada do aux`, 'a opção leva o nome da loja: o chip não mostra o id')
  } finally {
    await db.execute(sql`delete from usuarios where id = ${auxFechado}`)
    await db.execute(sql`delete from lojas where id = ${lojaPropria}`)
  }
})

test('aux_adm: efetivar com origem do próprio grupo grava a venda (controle da recusa da origem de outro grupo)', async () => {
  const moto = await a.novaMoto('PEP', a.base.lojaId, 'reservada')
  const pedido = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto}, ${a.base.lojaId}, ${a.auxId}) returning id`)
  const origemPropria = await idDoInsert(db, sql`insert into origens_venda (grupo_id, nome) values (${a.base.grupoId}, 'Origem do próprio grupo (efetivar)') returning id`)
  pagina.entrar(auxDeA(), a.base.grupoId)
  try {
    const r = await efetivarVendaAction(pedido, 'Cliente de teste', '52998224725', '1000', 'dinheiro', undefined, origemPropria)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal((await execRows(sql`select count(*)::int as n from vendas where moto_id = ${moto}`))[0].n, 1, 'a venda entrou')
  } finally {
    await db.execute(sql`delete from lancamentos_caixa where venda_id in (select id from vendas where moto_id = ${moto})`)
    await db.execute(sql`delete from vendas where moto_id = ${moto}`)
    await db.execute(sql`delete from historico_estoque where moto_id = ${moto}`)
    await db.execute(sql`delete from pedidos_venda where id = ${pedido}`)
    await db.execute(sql`delete from motos where id = ${moto}`)
    await db.execute(sql`delete from origens_venda where id = ${origemPropria}`)
  }
})
