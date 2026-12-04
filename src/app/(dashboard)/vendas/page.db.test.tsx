// Teste de banco da tela de Vendas (#473): os contadores (pedidos pendentes e vendidas sem venda) seguem a loja
// escolhida na URL, como a lista (spec #463, "os números da tela seguem a loja escolhida"). Só a fronteira de fora é
// simulada: sessão, cookie de grupo ativo e a navegação do Next. As consultas e a página rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, idDoInsert } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const P = 'VPG473'

type Sessao = { id: string; nome: string; email: string; papel: string; lojaId: string | null; contaId: string | null; gruposAcesso: string[]; gruposAprovacao: string[] }
let usuario: Sessao
let grupoAtivoCookie: string | undefined

class Desvio extends Error {
  constructor(readonly tipo: 'redirect' | 'notFound', readonly destino?: string) { super(tipo) }
}

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const headersMock = mock.module('next/headers', {
  namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && grupoAtivoCookie ? { value: grupoAtivoCookie } : undefined) }) },
})
const navMock = mock.module('next/navigation', {
  namedExports: {
    redirect: (destino: string) => { throw new Desvio('redirect', destino) },
    notFound: () => { throw new Desvio('notFound') },
    useRouter: () => ({ push() {}, replace() {}, refresh() {}, prefetch() {}, back() {} }),
    usePathname: () => '/vendas',
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({}),
  },
})

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']
let a: Awaited<ReturnType<typeof semearContaComMotos>>
let b: Awaited<ReturnType<typeof semearContaComMotos>>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  a = await semearContaComMotos(db, P, 'PA', '47300000000505', '47300000000606')
  b = await semearContaComMotos(db, P, 'PB', '47300000000707', '47300000000808')

  // Um pedido pendente e uma moto marcada como vendida sem venda em cada loja de A; um pedido em B.
  const pedido = (motoId: string, lojaId: string) =>
    idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${motoId}, ${lojaId}, ${a.auxId}) returning id`)
  await pedido(await a.novaMoto('PB', a.base.lojaId), a.base.lojaId)
  await pedido(await a.novaMoto('PO', a.outro.lojaId), a.outro.lojaId)
  await a.novaMoto('VB', a.base.lojaId, 'vendida')
  await a.novaMoto('VO', a.outro.lojaId, 'vendida')
  await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${await b.novaMoto('PX', b.base.lojaId)}, ${b.base.lojaId}, ${b.auxId}) returning id`)
})

after(async () => {
  const lojas = [a.base.lojaId, a.outro.lojaId, b.base.lojaId, b.outro.lojaId]
  await db.execute(sql`delete from pedidos_venda where loja_id = any(${sql.param(lojas)}::uuid[])`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId, b.base.contaId], prefixo: P })
  authMock.restore(); headersMock.restore(); navMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Sócio de A com os dois grupos da Conta A (o mesmo papel de quem vê os dois grupos).
const socioDeA = (): Sessao => ({
  id: a.socio.id, nome: 'Sócio', email: 'socio@teste.invalid', papel: 'admin_socio', lojaId: null,
  contaId: a.base.contaId, gruposAcesso: [a.base.grupoId, a.outro.grupoId], gruposAprovacao: [],
})

async function abrir(params: Record<string, string>): Promise<string | Desvio> {
  try {
    return renderToStaticMarkup(createElement('div', null, await Pagina({ searchParams: Promise.resolve(params) })))
  } catch (e) {
    if (e instanceof Desvio) return e
    throw e
  }
}

test('sem loja na URL: os contadores de pedidos pendentes e de vendidas sem venda contam as lojas dos dois grupos', async () => {
  usuario = socioDeA()
  grupoAtivoCookie = undefined
  const html = await abrir({})
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Pedidos Pendentes (2)'), 'dois pedidos pendentes, um de cada grupo')
  assert.ok(html.includes('Marcadas como vendida sem venda registrada (2)'), 'duas motos vendidas sem venda, uma de cada grupo')
})

test('loja do segundo grupo na URL: os contadores contam só essa loja', async () => {
  usuario = socioDeA()
  const html = await abrir({ loja: a.outro.lojaId })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Pedidos Pendentes (1)'), 'o pedido da loja escolhida, não o do outro grupo')
  assert.ok(html.includes('Marcadas como vendida sem venda registrada (1)'), 'a moto da loja escolhida, não a do outro grupo')
})

test('loja de outra Conta na URL: cai no padrão; os contadores ficam com as lojas de A, sem o pedido de B', async () => {
  usuario = socioDeA()
  const html = await abrir({ loja: b.base.lojaId })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Pedidos Pendentes (2)'), 'padrão da Conta A, sem o pedido da loja de B')
  assert.ok(!html.includes('Pedidos Pendentes (3)'))
})
