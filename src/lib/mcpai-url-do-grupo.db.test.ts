// Teste de banco: PIX, Despesas e Cartões abrem o mcp.ai pela URL do grupo que sincroniza, mesmo com outro grupo de
// chave própria cadastrado. Só o fetch (o mcp.ai) é falso; a credencial cifrada, o banco e os três caminhos são os de verdade.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const envOriginal = process.env.MCPAI_ENDPOINT_URL
process.env.MCPAI_ENDPOINT_URL = 'https://api.mcp.ai/global/token-global-ficticio'

const URL_A = 'https://api.mcp.ai/a/token-a-ficticio'
const URL_B = 'https://api.mcp.ai/b/token-b-ficticio'

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let sincronizarPix: typeof import('@/lib/pix-sync')['sincronizarPix']
let sincronizarSaidas: typeof import('@/app/(dashboard)/despesas/open-finance')['sincronizarSaidas']
let buscarFaturasCartao: typeof import('@/lib/mcpai')['buscarFaturasCartao']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ sincronizarPix } = await import('@/lib/pix-sync'))
  ;({ sincronizarSaidas } = await import('@/app/(dashboard)/despesas/open-finance'))
  ;({ buscarFaturasCartao } = await import('@/lib/mcpai'))
})

// Cada URL recebida pelo fetch falso, na ordem. As respostas vêm vazias: o que a prova é a URL, não o extrato.
const urlsChamadas: string[] = []
const fetchOriginal = globalThis.fetch
globalThis.fetch = (async (alvo: string | URL | Request, init?: RequestInit) => {
  urlsChamadas.push(String(alvo))
  const corpo = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string }
  const resposta = (resultado: unknown, sessao?: string) => new Response(
    `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: corpo.id, result: resultado })}\n\n`,
    { headers: sessao ? { 'mcp-session-id': sessao } : {} },
  )
  if (corpo.method === 'initialize') return resposta({}, 's1')
  return resposta({ content: [{ text: JSON.stringify({ results: [] }) }] })
}) as typeof fetch

after(async () => {
  globalThis.fetch = fetchOriginal
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

// Grupo com a chave do mcp.ai cifrada na linha, como o cadastro em /admin/grupos.
async function grupo(chave: string) {
  const cnpj = cnpjNovo()
  const base = await semearContaBase(db, { prefixo: 'MCPURL', nome: randomUUID(), cnpj })
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(chave)} where id = ${base.grupoId}`)
  return { id: base.grupoId, cnpj }
}

async function chamandoOMcp<T>(executar: () => Promise<T>): Promise<{ resultado: T; urls: string[] }> {
  urlsChamadas.length = 0
  const resultado = await executar()
  return { resultado, urls: [...new Set(urlsChamadas)] }
}

test('sincronização do PIX do grupo B fala só com a URL de B', async () => {
  await grupo(URL_A)
  const b = await grupo(URL_B)
  const { resultado, urls } = await chamandoOMcp(() => sincronizarPix(b))
  assert.equal(resultado.ok, true, resultado.ok ? '' : resultado.erro)
  assert.deepEqual(urls, [URL_B])
})

test('sincronização das Despesas do grupo B fala só com a URL de B', async () => {
  await grupo(URL_A)
  const b = await grupo(URL_B)
  const { resultado, urls } = await chamandoOMcp(() => sincronizarSaidas(b, 'forcado'))
  assert.equal(resultado.ok, true, resultado.ok ? '' : resultado.erro)
  assert.deepEqual(urls, [URL_B])
})

test('faturas dos cartões do grupo B falam só com a URL de B', async () => {
  await grupo(URL_A)
  const b = await grupo(URL_B)
  const { resultado, urls } = await chamandoOMcp(() => buscarFaturasCartao(b.id, b.cnpj))
  assert.equal(resultado.ok, true, resultado.ok ? '' : resultado.erro)
  assert.deepEqual(urls, [URL_B])
})
