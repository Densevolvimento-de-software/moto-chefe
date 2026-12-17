// Saldo das contas pelo mcp.ai com a credencial lida do banco (grupo, chave cifrada, CNPJ). Só o `fetch`
// é falso, no lugar do mcp.ai. Prova o que a tela de uma Conta recebe, inclusive quando a lista do
// provedor traz conta de outra Conta.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

const PREFIXO = 'MCPSALDO'
const URL_DA_CONTA_A = 'https://mcp.invalido.test/conta-a'
const URL_DA_CONTA_B = 'https://mcp.invalido.test/conta-b'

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
async function semearConta(chave: string): Promise<{ id: string; cnpj: string; cnpjs: { cnpj: string; ativo: boolean }[] }> {
  const cnpj = cnpjNovo()
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj })
  contaIds.push(base.contaId)
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(chave)} where id = ${base.grupoId}`)
  return { id: base.grupoId, cnpj, cnpjs: [{ cnpj, ativo: true }] }
}

let contasDoProvedor: unknown[] = []
let saldosDoProvedor: unknown[] = []
let pedidosDeSaldo: string[][] = []
function provedorCom(contas: unknown[], saldos: unknown[]) {
  contasDoProvedor = contas
  saldosDoProvedor = saldos
  pedidosDeSaldo = []
}

const conta = (id: string, cnpj: string) => ({ id, bank: 'Banco de teste', subtype: 'CHECKING_ACCOUNT', taxNumber: cnpj, number: '1', name: id })

// Resposta do mcp.ai no formato SSE que o cliente lê.
const sse = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

function mcpFalso(init?: RequestInit): Response {
  const corpo = JSON.parse(String(init?.body ?? '{}')) as {
    id: number
    method: string
    params?: { name?: string; arguments?: { account_ids?: string[] } }
  }
  if (corpo.method === 'initialize') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
  const nome = corpo.params?.name
  const resposta = (payload: unknown) => sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
  if (nome === 'openfinance_list_accounts') return resposta({ results: contasDoProvedor })
  if (nome === 'openfinance_get_account_balance') {
    const ids = corpo.params?.arguments?.account_ids ?? []
    pedidosDeSaldo.push(ids)
    return resposta({ results: saldosDoProvedor.filter(s => ids.includes((s as { account_id: string }).account_id)) })
  }
  if (nome === 'openfinance_force_sync') return resposta({ ok: true })
  throw new Error(`chamada inesperada ao mcp.ai falso: ${nome ?? corpo.method}`)
}

globalThis.fetch = (async (alvo: string | URL | Request, init?: RequestInit) => {
  if (String(alvo) !== URL_DA_CONTA_A) throw new Error(`fetch inesperado: ${String(alvo)}`)
  return mcpFalso(init)
}) as typeof fetch

test('Conta com credencial: lê o saldo em objeto (tempo real) e o saldo em texto com realtime false e data', async () => {
  const gA = await semearConta(URL_DA_CONTA_A)
  const cnpjA = gA.cnpj
  provedorCom(
    [conta('conta-tempo-real', cnpjA), conta('conta-api-classica', cnpjA)],
    [
      { account_id: 'conta-tempo-real', balance: { balance: '1234.56' } },
      {
        account_id: 'conta-api-classica',
        balance: '987.65',
        realtime: false,
        warning: 'Conexão via API clássica. Retornando o saldo da última sincronização.',
        updatedAt: '2026-12-04T17:30:00.000Z',
      },
    ],
  )
  const r = await buscarSaldosBancarios(gA, () => {})
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  const porId = Object.fromEntries(r.contas.map(c => [c.id, c.saldo]))
  assert.deepEqual(porId['conta-api-classica'], { valor: '987.65', tempoReal: false, atualizadoEm: '2026-12-04T17:30:00.000Z' })
  assert.deepEqual(porId['conta-tempo-real'], { valor: '1234.56', tempoReal: true, atualizadoEm: null })
})

test('conta de outro CNPJ (outra Conta) na lista do mcp.ai não entra no resultado da Conta A e o saldo dela não é pedido', async () => {
  const gA = await semearConta(URL_DA_CONTA_A)
  const cnpjA = gA.cnpj
  const gB = await semearConta(URL_DA_CONTA_B)
  const cnpjB = gB.cnpj
  provedorCom(
    [conta('conta-a', cnpjA), conta('conta-b', cnpjB)],
    [
      { account_id: 'conta-a', balance: { balance: '100.00' } },
      { account_id: 'conta-b', balance: '555.55', realtime: false, updatedAt: '2026-12-04T17:30:00.000Z' },
    ],
  )
  const r = await buscarSaldosBancarios(gA, () => {})
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(r.contas.map(c => c.id), ['conta-a'])
  assert.deepEqual(pedidosDeSaldo, [['conta-a']])
})

test('saldo em texto sem realtime false fica indisponível (null), não vira saldo de tempo real', async () => {
  const gA = await semearConta(URL_DA_CONTA_A)
  const cnpjA = gA.cnpj
  provedorCom(
    [conta('conta-classica-sem-marca', cnpjA)],
    [{ account_id: 'conta-classica-sem-marca', balance: '987.65' }],
  )
  const r = await buscarSaldosBancarios(gA, () => {})
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(r.contas.map(c => [c.id, c.saldo]), [['conta-classica-sem-marca', null]])
})
