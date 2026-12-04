// Teste de banco da tela de Vendas (#473): os contadores (pedidos pendentes e vendidas sem venda) seguem a loja
// escolhida na URL (spec #463, "os números da tela seguem a loja escolhida"), e o diálogo Criar pedido segue o
// grupo ativo (spec #463, "Escopo de ações: nenhuma mudança"). A sessão e o cookie são a fronteira simulada; as
// consultas e a página rodam de verdade.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'
import { arvoreDaPagina, entrarComo, htmlDaPagina, propsDe, restaurarMocks, type Sessao } from '@/test/renderizar-pagina'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const P = 'VPG473'

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']
// Importado no before: o componente puxa @/lib/db, que só pode subir depois de DATABASE_URL ser o banco de teste.
let CriarPedidoDialog: typeof import('./components/criar-pedido-dialog')['CriarPedidoDialog']
let a:Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>
let c: Base
let socioC: string
let dispBase: string
let dispOutro: string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  ;({ CriarPedidoDialog } = await import('./components/criar-pedido-dialog'))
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
})

after(async () => {
  restaurarMocks()
  const lojas = [a.base.lojaId, a.outro.lojaId, b.base.lojaId, b.outro.lojaId]
  await db.execute(sql`delete from pedidos_venda where loja_id = any(${sql.param(lojas)}::uuid[])`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId, c.contaId], prefixo: P })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Sócio de A com os dois grupos da Conta A (o mesmo papel de quem vê os dois grupos).
const socioDeA = (): Sessao => ({
  id: a.socio.id, nome: 'Sócio', email: 'socio@teste.invalid', papel: 'admin_socio', lojaId: null,
  contaId: a.base.contaId, gruposAcesso: [a.base.grupoId, a.outro.grupoId], gruposAprovacao: [],
})

const ordenado = (xs: string[]) => [...xs].sort()

test('sem loja na URL: os contadores de pedidos pendentes e de vendidas sem venda contam as lojas dos dois grupos', async () => {
  entrarComo(socioDeA())
  const html = await htmlDaPagina(Pagina, {})
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Pedidos Pendentes (2)'), 'dois pedidos pendentes, um de cada grupo')
  assert.ok(html.includes('Marcadas como vendida sem venda registrada (2)'), 'duas motos vendidas sem venda, uma de cada grupo')
})

test('loja do segundo grupo na URL: os contadores contam só essa loja', async () => {
  entrarComo(socioDeA())
  const html = await htmlDaPagina(Pagina, { loja: a.outro.lojaId })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Pedidos Pendentes (1)'), 'o pedido da loja escolhida, não o do outro grupo')
  assert.ok(html.includes('Marcadas como vendida sem venda registrada (1)'), 'a moto da loja escolhida, não a do outro grupo')
})

test('loja de outra Conta na URL: cai no padrão de A; a moto vendida sem venda e o pedido da Conta B não entram nos contadores', async () => {
  entrarComo(socioDeA())
  const html = await htmlDaPagina(Pagina, { loja: b.base.lojaId })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Pedidos Pendentes (2)'), 'padrão da Conta A, sem o pedido da loja de B')
  assert.ok(html.includes('Marcadas como vendida sem venda registrada (2)'), 'padrão da Conta A, sem a moto vendida sem venda da loja de B')
  assert.ok(!html.includes('Pedidos Pendentes (3)'))
})

test('Criar pedido, sócio com dois grupos e grupo ativo A: o diálogo lista só as motos do grupo ativo', async () => {
  entrarComo(socioDeA(), a.base.grupoId)
  const arvore = await arvoreDaPagina(Pagina, {})
  assert.ok(!(arvore instanceof Error), 'a página deve abrir')
  const dialogo = propsDe(arvore, CriarPedidoDialog)
  assert.ok(dialogo, 'o diálogo Criar pedido está na página')
  const ids = (dialogo.motos as { id: string }[]).map(m => m.id)
  assert.deepEqual(ordenado(ids), ordenado([dispBase]), 'só a moto do grupo ativo; a do outro grupo de A fica de fora')
  assert.ok(!ids.includes(dispOutro))
})

test('grupo ativo sem nenhuma loja: a página abre e o diálogo Criar pedido fica sem motos', async () => {
  entrarComo({ id: socioC, nome: 'Sócio C', email: `socio-c-${randomUUID()}@teste.invalid`, papel: 'admin_socio', lojaId: null, contaId: c.contaId, gruposAcesso: [c.grupoId], gruposAprovacao: [] }, c.grupoId)
  const arvore = await arvoreDaPagina(Pagina, {})
  assert.ok(!(arvore instanceof Error), 'a página deve abrir, sem erro de consulta')
  const dialogo = propsDe(arvore, CriarPedidoDialog)
  assert.ok(dialogo, 'o diálogo Criar pedido está na página')
  assert.deepEqual(dialogo.motos, [])
})
