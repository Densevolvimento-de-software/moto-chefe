// Teste de banco do recibo de venda de peças (#627), contra o Postgres descartável.
// Só a fronteira de fora é simulada: sessão, cookies e o redirect/notFound do Next. Escopo, empresa e consulta rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { idDoInsert, semearDoisCnpjs, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Sessao = { id: string; email: string; papel: string; lojaId: string | null; contaId: string | null; gruposAcesso: string[] }
let usuario: Sessao

class Desvio extends Error {
  constructor(readonly tipo: 'redirect' | 'notFound', readonly destino?: string) { super(tipo) }
}

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const headersMock = mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })
const navMock = mock.module('next/navigation', {
  namedExports: {
    redirect: (destino: string) => { throw new Desvio('redirect', destino) },
    notFound: () => { throw new Desvio('notFound') },
  },
})

type Db = typeof import('@/lib/db')
let db: Db['db']
let Pagina: typeof import('./page')['default']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
})
after(async () => {
  authMock.restore(); headersMock.restore(); navMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'PEC627'

/** Venda de peças na loja (sem itens: o cabeçalho da empresa é o que este teste confere). */
async function vendaDePecas(lojaId: string, usuarioId: string) {
  return idDoInsert(db, sql`insert into vendas_pecas (loja_id, vendedor_id, forma_pagamento, valor_total, cliente_nome)
    values (${lojaId}, ${usuarioId}, 'pix', 100, 'Cliente') returning id`)
}

async function renderizar(vendaId: string) {
  return renderToStaticMarkup(createElement('div', null, await Pagina({ params: Promise.resolve({ id: vendaId }) })))
}

test('recibo da venda de peças da loja do CNPJ A sai com a razão e o CNPJ de A, não os do grupo nem os do CNPJ B', async () => {
  const s = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: randomUUID().slice(0, 8) })
  const usuarioId = await semearUsuario(db, s, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  usuario = { id: usuarioId, email: 'aux@teste.invalid', papel: 'aux_adm', lojaId: s.lojaId, contaId: s.contaId, gruposAcesso: [s.grupoId] }
  const html = await renderizar(await vendaDePecas(s.lojaId, usuarioId))
  assert.ok(html.includes('EMPRESA A'))
  assert.ok(html.includes(formatarCpfCnpj(s.cnpjA)))
  assert.equal(html.includes('EMPRESA B'), false)
  assert.equal(html.includes('EMPRESA GRUPO'), false)
  assert.equal(html.includes(formatarCpfCnpj(s.cnpjB)), false)
})

test('recibo da venda de peças da loja do CNPJ B sai com a razão e o CNPJ de B', async () => {
  const s = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: randomUUID().slice(0, 8) })
  const usuarioId = await semearUsuario(db, s, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  usuario = { id: usuarioId, email: 'aux@teste.invalid', papel: 'aux_adm', lojaId: s.lojaBId, contaId: s.contaId, gruposAcesso: [s.grupoId] }
  const html = await renderizar(await vendaDePecas(s.lojaBId, usuarioId))
  assert.ok(html.includes('EMPRESA B'))
  assert.ok(html.includes(formatarCpfCnpj(s.cnpjB)))
  assert.equal(html.includes('EMPRESA GRUPO'), false)
})

test('recibo de venda de peças de outra Conta não abre: a página responde não encontrada', async () => {
  const a = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: randomUUID().slice(0, 8) })
  const b = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: randomUUID().slice(0, 8) })
  const usuarioId = await semearUsuario(db, b, { papel: 'aux_adm', rotulo: 'aux', comConta: true })
  usuario = { id: usuarioId, email: 'auxb@teste.invalid', papel: 'aux_adm', lojaId: b.lojaId, contaId: b.contaId, gruposAcesso: [b.grupoId] }
  const vendaDeA = await vendaDePecas(a.lojaId, usuarioId)
  await assert.rejects(Pagina({ params: Promise.resolve({ id: vendaDeA }) }), (e: unknown) => e instanceof Desvio && e.tipo === 'notFound')
})
