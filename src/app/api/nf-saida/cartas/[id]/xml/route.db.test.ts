// Teste de banco: XML da carta de correção (#187). Fronteira simulada: sessão, cookie do grupo ativo e a rede da
// Nota Gateway (fetch). Leitura da carta na Conta, papel, ambiente e a escolha da configuração rodam de verdade.
// Tudo sintético: tokens, empresaId, chave, CNPJ e nomes inventados.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, semearContaBase, semearSegundoCnpj, semearUsuario } from '@/test/semear-conta'
import { formatarCpfCnpj } from '@/lib/documento'
import { CHAVE, XML } from '@/test/carta-pdf-sintetica'
import { semearNotaDeCartas } from '@/test/semear-carta-correcao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

let sessao: Record<string, unknown> | null = null
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (!sessao) throw new Error('sem sessão'); return sessao } } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
]

// NG simulada: o XML da carta, e o que foi pedido (para provar que não houve chamada).
let pedidos: string[] = []
const fetchOriginal = globalThis.fetch

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let GET: typeof import('./route')['GET']
before(async () => {
  globalThis.fetch = (async (u: string) => {
    pedidos.push(u)
    return new Response(XML, { status: 200 })
  }) as typeof fetch
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ GET } = await import('./route'))
})
after(async () => {
  globalThis.fetch = fetchOriginal
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})
afterEach(() => mock.restoreAll())
beforeEach(() => {
  sessao = null
  pedidos = []
})

async function conta(nome: string) {
  const suf = randomUUID()
  const base = await semearContaBase(db, { prefixo: 'CARTAXML187', nome: `${nome} ${suf}`, cnpj: cnpjDeTeste() })
  const aux = await semearUsuario(db, base, { papel: 'aux_adm' })
  await db.execute(sql`insert into notagateway_config (grupo_id, token, empresa_id, ambiente)
    values (${base.grupoId}, ${cifrar(`tok-${suf}`)}, ${`emp-${suf}`}, 'Homologacao')`)
  const { carta, notaId } = await semearNotaDeCartas(db, base.grupoId, { sufixo: suf, chave: CHAVE, cliente: {} })
  const como = { id: aux, papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId, gruposAcesso: [], papeisExtras: [], modulosExtras: [] }
  return { ...base, carta, notaId, como }
}

const baixar = async (id: string) => {
  const r = await GET(new Request(`http://localhost/api/nf-saida/cartas/${id}/xml`) as never, { params: Promise.resolve({ id }) })
  return { status: r.status, buffer: Buffer.from(await r.arrayBuffer()) }
}
const corpoJson = (b: Buffer) => JSON.parse(b.toString('utf8'))

test('carta de NF do 2º CNPJ com a configuração só do 1º: 409 com a frase de configuração, sem chamar a NG', async () => {
  const a = await conta('A')
  sessao = a.como
  const idCarta = await a.carta('autorizada')
  const cnpjB = await semearSegundoCnpj(db, a.grupoId)
  await db.execute(sql`update notas_fiscais_saida set cnpj_grupo_id = ${cnpjB} where id = ${a.notaId}`)
  await db.execute(sql`update notas_fiscais_saida_cartas set cnpj_grupo_id = ${cnpjB} where id = ${idCarta}`)
  const { status, buffer } = await baixar(idCarta)
  assert.equal(status, 409)
  assert.equal(corpoJson(buffer).error, `Esta NF é do CNPJ ${formatarCpfCnpj(await cnpjDoId(db, cnpjB))}, que está sem empresa na Nota Gateway. Peça à administração.`)
  assert.deepEqual(pedidos, [])
})

test('Conta B pedindo o XML da carta da Conta A recebe o mesmo 404 de id inexistente, sem chamar a NG', async () => {
  const a = await conta('A')
  const b = await conta('B')
  sessao = b.como
  const daA = await baixar(await a.carta('autorizada'))
  const inexistente = await baixar(randomUUID())
  assert.equal(daA.status, 404)
  assert.equal(inexistente.status, 404)
  assert.deepEqual(corpoJson(daA.buffer), corpoJson(inexistente.buffer))
  assert.deepEqual(pedidos, [])
})

test('id que não é UUID responde 404, com o mesmo corpo do id inexistente', async () => {
  const a = await conta('A')
  sessao = a.como
  const { status, buffer } = await baixar('nao-e-uuid')
  assert.equal(status, 404)
  assert.deepEqual(corpoJson(buffer), corpoJson((await baixar(randomUUID())).buffer))
})
