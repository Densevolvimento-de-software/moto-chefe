// Saldo das contas com o mcp.ai falso só na fronteira (a rede, fetch, e a credencial do grupo, que lê o banco).
// Prova o que a tela recebe para cada formato de saldo que o provedor devolve.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'

const CNPJ = '00000000000191'
const URL_FALSA = 'https://mcp.invalido.test/mcp'
mock.module('./mcpai-credencial', {
  namedExports: {
    credencialMcpDoGrupo: async () => ({ url: URL_FALSA, chavePropria: true, contasPixIds: [] }),
    endpointMcpDoGrupo: async () => URL_FALSA,
  },
})

// Open Finance normal: balance é objeto e não vem marcado como "não tempo real".
// API clássica (Itaú de Maringá, Bradesco de Londrina): balance é texto, com realtime false e updatedAt.
const CONTAS = [
  { id: 'conta-tempo-real', bank: 'Banco Tempo Real', subtype: 'CHECKING_ACCOUNT', taxNumber: CNPJ, number: '1', name: 'A' },
  { id: 'conta-api-classica', bank: 'Banco API Classica', subtype: 'CHECKING_ACCOUNT', taxNumber: CNPJ, number: '2', name: 'B' },
]

const SALDOS = [
  { account_id: 'conta-tempo-real', balance: { balance: '1234.56' } },
  {
    account_id: 'conta-api-classica',
    balance: '987.65',
    realtime: false,
    warning: 'Conexão via API clássica. Retornando o saldo da última sincronização.',
    updatedAt: '2026-12-04T17:30:00.000Z',
  },
]

const json = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

function mcpFalso(url: string | URL, init?: RequestInit): Response {
  const corpo = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string; params?: { name?: string } }
  if (corpo.method === 'initialize') return json({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
  const nome = corpo.params?.name
  const texto = (payload: unknown) => ({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
  if (nome === 'openfinance_list_accounts') return json(texto({ results: CONTAS }))
  if (nome === 'openfinance_get_account_balance') return json(texto({ results: SALDOS }))
  throw new Error(`chamada inesperada ao mcp.ai falso: ${nome ?? corpo.method}`)
}

const fetchOriginal = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchOriginal })

let buscarSaldosBancarios: typeof import('./mcpai').buscarSaldosBancarios
before(async () => {
  ;({ buscarSaldosBancarios } = await import('./mcpai'))
})

test('saldo em objeto (tempo real) e saldo em texto marcado como não tempo real: os dois são lidos', async () => {
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => mcpFalso(url, init)) as typeof fetch
  const r = await buscarSaldosBancarios(CNPJ)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  const porId = Object.fromEntries(r.contas.map(c => [c.id, c.saldo]))
  assert.deepEqual(porId['conta-api-classica'], { valor: '987.65', tempoReal: false, atualizadoEm: '2026-12-04T17:30:00.000Z' })
  assert.deepEqual(porId['conta-tempo-real'], { valor: '1234.56', tempoReal: true, atualizadoEm: null })
})

test('saldo em texto sem realtime false fica indisponível: não vira saldo de tempo real', async () => {
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const corpo = JSON.parse(String(init?.body ?? '{}')) as { params?: { name?: string } }
    if (corpo.params?.name !== 'openfinance_get_account_balance') return mcpFalso(url, init)
    const semMarca = { results: [{ account_id: 'conta-api-classica', balance: '987.65' }] }
    return json({ jsonrpc: '2.0', id: 3, result: { content: [{ text: JSON.stringify(semMarca) }] } })
  }) as typeof fetch
  const r = await buscarSaldosBancarios(CNPJ)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.equal(r.contas.find(c => c.id === 'conta-api-classica')?.saldo, null)
})
