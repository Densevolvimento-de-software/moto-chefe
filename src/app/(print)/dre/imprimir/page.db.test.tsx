// Teste de banco do DRE impresso (#705), contra o Postgres descartável.
// Só a fronteira de fora é simulada: sessão, cookie de grupo ativo e o redirect do Next.
// Escopo de lojas, o gate de acesso e a consulta do DRE rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { sql } from 'drizzle-orm'
import { type Base, cnpjDeTeste, nomeDeTeste, semearContaBase, semearLoja, semearUsuario } from '@/test/semear-conta'
import { semearVendaPeca } from '@/test/semear-alvos-conciliacao'
import { semearDespesa } from '@/test/semear-despesas'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Sessao = {
  id: string; nome: string; email: string; papel: string; lojaId: string | null; contaId: string | null
  gruposAcesso: string[]; gruposAprovacao: string[]; modulosExtras?: string[] | null; modulosBloqueados?: string[] | null
}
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

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ default: Pagina } = await import('./page'))
})
after(async () => {
  authMock.restore(); headersMock.restore(); navMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'IMP705'
const EM = '2026-10-05T15:00:00Z'
const EMITIDO = /Emitido em [^<]*/

// Conta A com três lojas (a2 é a da URL; a3 é inativa), Conta B à parte. Outubro/2026: peça de 100 na A1, 500 na A2,
// 300 na A3 (inativa) e 30 de despesa sem loja (o Geral); 7777 de peça na B1, que nunca pode aparecer para a A.
async function cenario() {
  const suf = randomUUID().slice(0, 8)
  const a = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-a`, cnpj: cnpjDeTeste() })
  const a2Nome = `${PREFIXO} ${suf} Loja A2`
  const a2Id = await semearLoja(db, a.grupoId, a2Nome)
  const a3Nome = `${PREFIXO} ${suf} Loja A3`
  const a3Id = await semearLoja(db, a.grupoId, a3Nome)
  await db.execute(sql`update lojas set ativa = false where id = ${a3Id}`)
  const b = await semearContaBase(db, { prefixo: PREFIXO, nome: `${suf}-b`, cnpj: cnpjDeTeste() })
  const socioA = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  const auxA = await semearUsuario(db, a, { papel: 'aux_adm', rotulo: 'aux' })
  const vendedorB = await semearUsuario(db, b, { papel: 'vendedor', rotulo: 'vend' })

  await semearVendaPeca(db, { lojaId: a.lojaId, usuarioId: auxA, em: EM }, [{ tipo: 'dinheiro', valor: 100 }])
  await semearVendaPeca(db, { lojaId: a2Id, usuarioId: auxA, em: EM }, [{ tipo: 'dinheiro', valor: 500 }])
  await semearVendaPeca(db, { lojaId: a3Id, usuarioId: auxA, em: EM }, [{ tipo: 'dinheiro', valor: 300 }])
  await semearDespesa(db, { grupoId: a.grupoId, usuarioId: auxA, categoria: 'Internet', lojaId: null, valor: '30.00', data: '2026-10-09' })
  await semearVendaPeca(db, { lojaId: b.lojaId, usuarioId: vendedorB, em: EM }, [{ tipo: 'dinheiro', valor: 7777 }])

  return { a, a1Nome: nomeDeTeste(PREFIXO, a.nome, 'Loja'), a2Id, a2Nome, a3Id, a3Nome, b, socioA, auxA }
}

const sessao = (id: string, base: Base, papel: string, lojaId: string | null = base.lojaId, extras: Partial<Sessao> = {}): Sessao =>
  ({ id, nome: `${papel}-teste`, email: `${papel}-${id}@teste.invalid`, papel, lojaId, contaId: base.contaId, gruposAcesso: papel === 'admin_socio' ? [base.grupoId] : [], gruposAprovacao: [], ...extras })

async function abrir(params: Record<string, string>): Promise<string | Desvio> {
  try {
    return renderToStaticMarkup(createElement('div', null, await Pagina({ searchParams: Promise.resolve(params) })))
  } catch (e) {
    if (e instanceof Desvio) return e
    throw e
  }
}

test('com loja na URL, a impressão traz o nome e o valor dela, e não os da outra loja, sem Geral nem TOTAL', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({ mes: '2026-10', aba: 'lojas', loja: c.a2Id })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes(`outubro de 2026 · ${c.a2Nome}`))
  assert.ok(html.includes(c.a2Nome))
  assert.match(html, /R\$\s500</, 'a peça de 500 da loja escolhida')
  assert.ok(!html.includes(c.a1Nome), 'o nome da outra loja da Conta não aparece')
  assert.doesNotMatch(html, /R\$\s100</, 'a peça de 100 da outra loja não aparece')
  assert.ok(!html.includes('>Geral (Empresa)<') && !html.includes('>TOTAL<'), 'a tabela não tem coluna Geral nem TOTAL')
})

test('com loja inativa na URL, a impressão traz o nome e o valor dela, sem Geral nem TOTAL', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({ mes: '2026-10', aba: 'lojas', loja: c.a3Id })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes(`outubro de 2026 · ${c.a3Nome}`))
  assert.match(html, /R\$\s300</, 'a peça de 300 da loja inativa escolhida')
  assert.ok(!html.includes('>Geral (Empresa)<') && !html.includes('>TOTAL<'), 'a tabela não tem coluna Geral nem TOTAL')
})

test('sem loja na URL, a impressão é por loja, com Geral e TOTAL', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const html = await abrir({ mes: '2026-10', aba: 'lojas' })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('outubro de 2026 · por loja'))
  assert.ok(html.includes('Geral (Empresa)') && html.includes('TOTAL'))
})

test('loja de outra Conta na URL sai igual à impressão sem loja, sem nome nem dado da Conta B', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const semLoja = await abrir({ mes: '2026-10', aba: 'lojas' })
  const deOutraConta = await abrir({ mes: '2026-10', aba: 'lojas', loja: c.b.lojaId })
  assert.ok(typeof semLoja === 'string' && typeof deOutraConta === 'string')
  assert.equal(deOutraConta.replace(EMITIDO, ''), semLoja.replace(EMITIDO, ''))
  assert.ok(!deOutraConta.includes(c.b.nome) && !deOutraConta.includes('7.777') && !deOutraConta.includes('7777'))
})

test('admin_socio com o módulo DRE bloqueado para ele: a impressão recusa e manda para o dashboard', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null, { modulosBloqueados: ['dre'] })
  grupoAtivoCookie = undefined
  const resposta = await abrir({ mes: '2026-10' })
  assert.ok(resposta instanceof Desvio)
  assert.equal(resposta.destino, '/dashboard')
})

test('aux_adm com o módulo DRE liberado para ele: a impressão abre', async () => {
  const c = await cenario()
  usuario = sessao(c.auxA, c.a, 'aux_adm', c.a.lojaId, { modulosExtras: ['dre'] })
  const html = await abrir({ mes: '2026-10' })
  assert.ok(typeof html === 'string')
  assert.ok(html.includes('outubro de 2026'))
})

test('aux_adm sem o módulo DRE é recusado: manda para o dashboard', async () => {
  const c = await cenario()
  usuario = sessao(c.auxA, c.a, 'aux_adm')
  const resposta = await abrir({ mes: '2026-10' })
  assert.ok(resposta instanceof Desvio)
  assert.equal(resposta.destino, '/dashboard')
})

test('mês inválido na URL (2026-13, 2026-00) não imprime "undefined" e sai igual à impressão sem mês', async () => {
  const c = await cenario()
  usuario = sessao(c.socioA, c.a, 'admin_socio', null)
  grupoAtivoCookie = undefined
  const semMes = await abrir({ aba: 'lojas' })
  assert.ok(typeof semMes === 'string')
  for (const mes of ['2026-13', '2026-00']) {
    const html = await abrir({ mes, aba: 'lojas' })
    assert.ok(typeof html === 'string', mes)
    assert.ok(!html.includes('undefined'), `${mes}: o cabeçalho não pode sair "undefined"`)
    assert.equal(html.replace(EMITIDO, ''), semMes.replace(EMITIDO, ''), mes)
  }
})
