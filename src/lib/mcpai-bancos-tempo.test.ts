// Saldos de Bancos com o mcp.ai que não responde. Só a fronteira de fora é falsa: o `fetch` (que trava até
// o sinal de cancelamento disparar, como o real) e a credencial. Prova que a busca termina sozinha no tempo
// limite, com a frase de erro da tela ou com a conta indisponível, e não fica presa.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'

const CNPJ = '00000000000191'
const URL_MCP = 'https://mcp.invalido.test/mcp'
mock.module('./mcpai-credencial', {
  exports: {
    credencialMcpDoGrupo: async () => ({ url: URL_MCP, chavePropria: true, contasPixIds: [] }),
    endpointMcpDoGrupo: async () => URL_MCP,
  },
})

let buscarSaldosBancarios: typeof import('./mcpai')['buscarSaldosBancarios']
before(async () => {
  ;({ buscarSaldosBancarios } = await import('./mcpai'))
})

const fetchOriginal = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchOriginal })

const json = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

// Trava até o sinal de cancelamento disparar; sem sinal, nunca termina.
const naoResponde = (req?: RequestInit) => new Promise<Response>((_, rejeitar) => {
  req?.signal?.addEventListener('abort', () => rejeitar(req.signal?.reason), { once: true })
})

// Um banco com uma conta do CNPJ. `travar` diz quais chamadas do mcp.ai não respondem.
function mcpFalso(travar: (nome: string) => boolean) {
  const nomes: string[] = []
  globalThis.fetch = (async (_url: string | URL, req?: RequestInit) => {
    const corpo = JSON.parse(String(req?.body ?? '{}')) as { id: number; method: string; params?: { name?: string } }
    const nome = corpo.params?.name ?? corpo.method
    nomes.push(nome)
    if (travar(nome)) return naoResponde(req)
    if (corpo.method === 'initialize') return json({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
    const payload = nome === 'openfinance_list_accounts'
      ? { results: [{ id: 'conta-1', bank: 'Banco de teste', subtype: 'CHECKING_ACCOUNT', taxNumber: CNPJ, number: '1', name: 'conta' }] }
      : { results: [], ok: true }
    return json({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
  }) as typeof fetch
  return nomes
}

test('initialize que não responde: a busca devolve a frase de tempo esgotado em poucos segundos', { timeout: 20_000 }, async () => {
  mcpFalso(nome => nome === 'initialize')
  const inicio = Date.now()
  const r = await buscarSaldosBancarios(CNPJ)
  const ms = Date.now() - inicio
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.erro, /não respondeu a tempo/)
  assert.ok(ms < 8_000, `demorou ${ms} ms`)
})

test('saldo que não responde nem depois do force_sync: a conta fica indisponível e a busca termina', { timeout: 45_000 }, async () => {
  const nomes = mcpFalso(nome => nome === 'openfinance_get_account_balance')
  const r = await buscarSaldosBancarios(CNPJ)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(r.contas.map(c => [c.id, c.saldo]), [['conta-1', null]])
  assert.equal(nomes.filter(n => n === 'openfinance_get_account_balance').length, 2)
})
