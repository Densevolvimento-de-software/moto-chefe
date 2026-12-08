// Teste de banco do relatório impresso de vendas (#505), contra o Postgres descartável.
// Só a fronteira de fora é simulada: sessão, cookie de grupo ativo e o redirect do Next.
// Escopo de lojas, filtros e a consulta rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, idDoInsert, semearContaBase, semearLoja, semearModelo, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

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
  },
})

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let gruposLiberadosVivos: typeof import('@/lib/grupos-liberados')['gruposLiberadosVivos']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
  ;({ usuarioDaRede, gruposLiberadosVivos } = await import('@/lib/grupos-liberados'))
})
after(async () => {
  authMock.restore(); headersMock.restore(); navMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'IMP505'
const reais = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// Uma venda efetivada numa loja, com cliente de nome conhecido e status de conciliação.
async function venda(lojaId: string, vendedorId: string, o: { cliente: string; valor: number; conciliacao?: string; diasAtras?: number }) {
  const modeloId = await semearModelo(db, `M505-${randomUUID().slice(0, 8)}`)
  const chassi = `IMP505${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`
  const motoId = await idDoInsert(db, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status)
    values (${chassi}, ${modeloId}, ${lojaId}, 'CINZA', '1', 'vendida') returning id`)
  const pedidoId = await idDoInsert(db, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id, status)
    values (${motoId}, ${lojaId}, ${vendedorId}, 'efetivado') returning id`)
  await db.execute(sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento, status_conciliacao, data_venda)
    values (${pedidoId}, ${motoId}, ${lojaId}, ${vendedorId}, ${vendedorId}, ${o.cliente}, '52998224725', ${o.valor}, 'pix', ${o.conciliacao ?? 'pendente'},
      now() - ${o.diasAtras ?? 0}::int * interval '1 day')`)
}

// Conta A (dois lojas no mesmo grupo), Conta B à parte e Conta C de onde vem o admin de rede, que
// recebe o grupo da Conta A como liberado.
async function cenario() {
  const suf = randomUUID()
  const a = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-a`, cnpj: cnpjDeTeste() })
  const a2Id = await semearLoja(db, a.grupoId, `${PREFIXO} ${suf} Loja A2`)
  const b = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-b`, cnpj: cnpjDeTeste() })
  const c = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-c`, cnpj: cnpjDeTeste() })

  const socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const auxA = await semearUsuario(db, a, { papel: 'aux_adm', rotulo: 'aux' })
  const vendedorA = await semearUsuario(db, a, { papel: 'vendedor', rotulo: 'vend' })
  const socioB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const redeC = await semearUsuario(db, c, { papel: 'admin_rede', rotulo: 'rede' })

  await venda(a.lojaId, vendedorA, { cliente: 'Cliente A1 pendente', valor: 1000, conciliacao: 'pendente' })
  await venda(a.lojaId, vendedorA, { cliente: 'Cliente A1 antigo', valor: 700, diasAtras: 45 })
  await venda(a2Id, vendedorA, { cliente: 'Cliente A2 conciliada', valor: 2000, conciliacao: 'aprovado' })
  await venda(b.lojaId, vendedorA, { cliente: 'Cliente B1', valor: 500 })
  await venda(c.lojaId, vendedorA, { cliente: 'Cliente C1 da rede', valor: 300 })
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${redeC}, ${a.grupoId}, ${socioA})`)

  return { a, a2Id, b, c, socioA, auxA, socioB, redeC }
}

const sessao = (id: string, base: Base, papel: string, lojaId: string | null = base.lojaId): Sessao =>
  ({ id, nome: `${papel}-teste`, email: `${papel}-${id}@teste.invalid`, papel, lojaId, contaId: base.contaId, gruposAcesso: papel === 'admin_socio' ? [base.grupoId] : [], gruposAprovacao: [] })

async function abrir(params: Record<string, string>): Promise<string | Desvio> {
  try {
    return renderToStaticMarkup(createElement('div', null, await Pagina({ searchParams: Promise.resolve(params) })))
  } catch (e) {
    if (e instanceof Desvio) return e
    throw e
  }
}

test('sócio vê as vendas das lojas do grupo, com o total da lista', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({})
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Cliente A1 pendente') && html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes('Cliente B1') && !html.includes('Cliente C1 da rede'))
  assert.ok(html.includes(reais(3000)))
})

test('aux_adm vê só a própria loja, mesmo com a outra loja da Conta na URL', async () => {
  const c = await cenario()
  usuario = sessao(c.auxA, c.a, 'aux_adm')
  const html = await abrir({ loja: c.a2Id })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Cliente A1 pendente'))
  assert.ok(!html.includes('Cliente A2 conciliada'))
})

test('vendedor é recusado: manda para o dashboard e não recebe nenhuma venda', async () => {
  const c = await cenario()
  usuario = sessao(c.auxA, c.a, 'vendedor')
  const resposta = await abrir({})
  assert.ok(resposta instanceof Desvio)
  assert.equal(resposta.tipo, 'redirect')
  assert.equal(resposta.destino, '/dashboard')
})

test('Conta B com a loja da Conta A na URL não recebe nada da Conta A', async () => {
  const c = await cenario()
  usuario = sessao(c.socioB, c.b, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({ loja: c.a.lojaId })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Cliente B1'))
  assert.ok(!html.includes('Cliente A1 pendente') && !html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes(c.a.nome))
})

test('filtro de conciliação do relatório traz só o status pedido na URL', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({ conc: 'conciliada' })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes('Cliente A1 pendente'))
})

test('admin de rede no grupo liberado vê o grupo liberado, não as vendas da própria Conta', async () => {
  const c = await cenario()
  const liberados = await gruposLiberadosVivos(c.redeC)
  const crua = { id: c.redeC, nome: 'rede-teste', email: `rede-${c.redeC}@teste.invalid`, papel: 'admin_rede', lojaId: null, contaId: c.c.contaId, gruposAcesso: [], gruposAprovacao: [] }
  usuario = usuarioDaRede(crua, liberados, c.a.grupoId) as unknown as Sessao
  grupoAtivoCookie = c.a.grupoId
  const html = await abrir({})
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Cliente A1 pendente') && html.includes('Cliente A2 conciliada'))
  assert.ok(!html.includes('Cliente C1 da rede'))
  grupoAtivoCookie = undefined
})

test('sem período na URL, o relatório traz os últimos 30 dias; com período, traz o que o período pede', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const padrao = await abrir({})
  assert.ok(typeof padrao === 'string')
  assert.ok(padrao.includes('Cliente A1 pendente'))
  assert.ok(!padrao.includes('Cliente A1 antigo'))
  const comPeriodo = await abrir({ de: '2000-01-01' })
  assert.ok(typeof comPeriodo === 'string')
  assert.ok(comPeriodo.includes('Cliente A1 antigo'))
})

test('filtro que não acha venda mostra o aviso de vazio e nenhum total', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({ q: 'CHASSI-QUE-NAO-EXISTE' })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('Nenhuma venda com estes filtros.'))
  assert.ok(!html.includes('Total:'))
})

// O total da impressão é a soma das linhas que ela mostra, o mesmo número da lista para cada papel.
const totalNaPagina = (valor: number) => new RegExp(`Total: (<!-- -->)?${reais(valor).replace(/[.$]/g, '\\$&')}`)

test('o total bate com a soma das vendas que cada papel vê', async () => {
  const c = await cenario()

  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const socio = await abrir({})
  assert.ok(typeof socio === 'string' && totalNaPagina(3000).test(socio))

  usuario = sessao(c.auxA, c.a, 'aux_adm')
  const aux = await abrir({})
  assert.ok(typeof aux === 'string' && totalNaPagina(1000).test(aux))

  usuario = sessao(c.socioB, c.b, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const contaB = await abrir({})
  assert.ok(typeof contaB === 'string' && totalNaPagina(500).test(contaB))

  const liberados = await gruposLiberadosVivos(c.redeC)
  usuario = usuarioDaRede({ id: c.redeC, nome: 'rede-teste', email: `rede-${c.redeC}@teste.invalid`, papel: 'admin_rede', lojaId: null, contaId: c.c.contaId, gruposAcesso: [], gruposAprovacao: [] }, liberados, c.a.grupoId) as unknown as Sessao
  grupoAtivoCookie = c.a.grupoId
  const rede = await abrir({})
  assert.ok(typeof rede === 'string' && totalNaPagina(3000).test(rede))
  grupoAtivoCookie = undefined
})
