// Saldos de Bancos com o mcp.ai que não responde. A credencial vem do banco, como em produção (grupo, chave
// cifrada, CNPJ); só o `fetch` é falso, no lugar do mcp.ai, e trava até o sinal de cancelamento disparar, como
// o real. Prova que a busca termina sozinha no tempo limite, com a frase de erro da tela ou com a conta
// indisponível, e não fica presa.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

const PREFIXO = 'MCPTEMPO'
const URL_MCP = 'https://mcp.invalido.test/mcp'

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let buscarSaldosBancarios: typeof import('./mcpai')['buscarSaldosBancarios']
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ buscarSaldosBancarios } = await import('./mcpai'))
})

const fetchOriginal = globalThis.fetch
const contaIds: string[] = []
after(async () => {
  globalThis.fetch = fetchOriginal
  if (contaIds.length > 0) await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// CNPJ só de dígitos e único: a credencial acha o grupo pelos dígitos entre todos os grupos ativos do banco.
const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

// Conta real no banco, com a chave do mcp.ai do grupo cifrada na linha dele.
async function semearConta(): Promise<{ id: string; cnpj: string; cnpjs: { cnpj: string; ativo: boolean }[] }> {
  const cnpj = cnpjNovo()
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj })
  contaIds.push(base.contaId)
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(URL_MCP)} where id = ${base.grupoId}`)
  return { id: base.grupoId, cnpj, cnpjs: [{ cnpj, ativo: true }] }
}

const json = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

// Trava até o sinal de cancelamento disparar; sem sinal, nunca termina.
const naoResponde = (req?: RequestInit) => new Promise<Response>((_, rejeitar) => {
  req?.signal?.addEventListener('abort', () => rejeitar(req.signal?.reason), { once: true })
})

// Um banco com uma conta do CNPJ. `travar` diz quais chamadas do mcp.ai não respondem.
function mcpFalso(cnpj: string, travar: (nome: string) => boolean) {
  const nomes: string[] = []
  globalThis.fetch = (async (_url: string | URL, req?: RequestInit) => {
    const corpo = JSON.parse(String(req?.body ?? '{}')) as { id: number; method: string; params?: { name?: string } }
    const nome = corpo.params?.name ?? corpo.method
    nomes.push(nome)
    if (travar(nome)) return naoResponde(req)
    if (corpo.method === 'initialize') return json({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
    const payload = nome === 'openfinance_list_accounts'
      ? { results: [{ id: 'conta-1', bank: 'Banco de teste', subtype: 'CHECKING_ACCOUNT', taxNumber: cnpj, number: '1', name: 'conta' }] }
      : { results: [], ok: true }
    return json({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
  }) as typeof fetch
  return nomes
}

test('initialize que não responde: a busca devolve a frase de tempo esgotado em poucos segundos', { timeout: 20_000 }, async () => {
  const g = await semearConta()
  const cnpj = g.cnpj
  mcpFalso(cnpj, nome => nome === 'initialize')
  const inicio = Date.now()
  const r = await buscarSaldosBancarios(g, () => {})
  const ms = Date.now() - inicio
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /não respondeu a tempo/)
  assert.ok(ms < 8_000, `demorou ${ms} ms`)
})

test('1ª leitura do saldo estoura o tempo: a conta fica indisponível e não há force_sync', { timeout: 45_000 }, async () => {
  const g = await semearConta()
  const cnpj = g.cnpj
  const nomes = mcpFalso(cnpj, nome => nome === 'openfinance_get_account_balance')
  const tarefas: Array<() => Promise<void>> = []
  const r = await buscarSaldosBancarios(g, tarefa => tarefas.push(tarefa))
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(r.contas.map(c => [c.id, c.saldo]), [['conta-1', null]])
  assert.equal(nomes.filter(n => n === 'openfinance_get_account_balance').length, 1)
  assert.equal(nomes.includes('openfinance_force_sync'), false)
  assert.equal(tarefas.length, 0)
})

test('conta sem saldo na resposta: a busca volta sem o force_sync, que roda depois da resposta', { timeout: 20_000 }, async () => {
  const g = await semearConta()
  const cnpj = g.cnpj
  const nomes = mcpFalso(cnpj, () => false)
  const tarefas: Array<() => Promise<void>> = []
  const r = await buscarSaldosBancarios(g, tarefa => tarefas.push(tarefa))
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(r.contas.map(c => [c.id, c.saldo]), [['conta-1', null]])
  assert.equal(nomes.includes('openfinance_force_sync'), false, 'force_sync rodou antes da resposta')
  assert.equal(tarefas.length, 1)
  await tarefas[0]()
  assert.equal(nomes.filter(n => n === 'openfinance_force_sync').length, 1)
  assert.equal(nomes.filter(n => n === 'openfinance_get_account_balance').length, 1, 'releitura na mesma carga')
})
