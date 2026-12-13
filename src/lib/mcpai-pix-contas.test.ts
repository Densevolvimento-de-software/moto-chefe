// Fio de buscarPixRecebidos / buscarSaidasOpenFinance com o mcp.ai falso só na fronteira: a rede (fetch) e a
// credencial do grupo (credencialMcpPeloGrupoId, que lê o banco). Prova em que tela a conta liberada (#236) entra.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { instalarMcpaiFalso } from '../test/mcpai-falso'

const CNPJ = '00000000000191'
const PERIODO = { inicio: new Date('2026-08-01T03:00:00.000Z'), fim: new Date('2026-09-30T02:59:59.000Z') }
const URL_FALSA = 'https://mcp.invalido.test/mcp'

let credencial = { url: URL_FALSA, chavePropria: true, contasPixIds: [] as string[] }
mock.module('./mcpai-credencial', {
  namedExports: {
    credencialMcpPeloGrupoId: async () => credencial,
  },
})

const OUTRO_CNPJ = '99999999000199'
const CONTAS = [
  { id: 'conta-grupo', item_id: 'cred-grupo', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', taxNumber: CNPJ, name: 'A' },
  { id: 'conta-outra', item_id: 'cred-outra', bank: 'Banco B', subtype: 'CHECKING_ACCOUNT', taxNumber: OUTRO_CNPJ, name: 'B' },
  // Credencial 'cred-x' (outro CNPJ): uma conta corrente, uma poupança e uma conta de pagamento. O cartão dela só aparece no type CREDIT.
  { id: 'conta-x-corrente', item_id: 'cred-x', bank: 'Banco X', subtype: 'CHECKING_ACCOUNT', taxNumber: OUTRO_CNPJ, name: 'X' },
  { id: 'conta-x-poupanca', item_id: 'cred-x', bank: 'Banco X', subtype: 'SAVINGS_ACCOUNT', taxNumber: OUTRO_CNPJ, name: 'X poupança' },
  { id: 'conta-x-pagamento', item_id: 'cred-x', bank: 'Banco X', subtype: 'PAYMENT_ACCOUNT', taxNumber: OUTRO_CNPJ, name: 'X pagamento' },
]
const CARTOES = [{ id: 'cartao-x', item_id: 'cred-x', bank: 'Banco X', subtype: 'CREDIT_CARD', name: 'X cartão' }]
const tx = (id: string, type: 'CREDIT' | 'DEBIT') => ({
  id, date: '2026-09-02T12:00:00.000Z', amount: type === 'CREDIT' ? '10.00' : '-10.00', type, operationType: 'PIX', description: id,
})
const TRANSACOES: Record<string, ReturnType<typeof tx>[]> = {
  'conta-grupo': [tx('pix-grupo', 'CREDIT'), tx('saida-grupo', 'DEBIT')],
  'conta-outra': [tx('pix-outra', 'CREDIT'), tx('saida-outra', 'DEBIT')],
  'conta-x-corrente': [tx('pix-x', 'CREDIT'), tx('saida-x', 'DEBIT')],
  'conta-x-poupanca': [tx('pix-x-poupanca', 'CREDIT')],
  'conta-x-pagamento': [tx('pix-x-pagamento', 'CREDIT')],
  'cartao-x': [tx('compra-cartao-x', 'DEBIT')],
}

const json = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

let contasLidas: string[] = []
function mcpFalso(init?: RequestInit): Response {
  const corpo = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string; params?: { name?: string; arguments?: { account_id?: string; type?: string } } }
  if (corpo.method === 'initialize') return json({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
  const nome = corpo.params?.name
  if (nome === 'openfinance_force_sync') return json({ jsonrpc: '2.0', id: corpo.id, result: {} })
  const texto = (payload: unknown) => ({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
  if (nome === 'openfinance_list_accounts') return json(texto({ results: corpo.params?.arguments?.type === 'CREDIT' ? CARTOES : CONTAS }))
  if (nome === 'openfinance_list_transactions') {
    const conta = corpo.params?.arguments?.account_id ?? ''
    contasLidas.push(conta)
    const txs = TRANSACOES[conta] ?? []
    return json(texto({ total: txs.length, totalPages: 1, results: txs }))
  }
  throw new Error(`chamada inesperada ao mcp.ai falso: ${nome ?? corpo.method}`)
}

const fetchOriginal = globalThis.fetch
afterEach(() => {
  globalThis.fetch = fetchOriginal
  contasLidas = []
  credencial = { url: URL_FALSA, chavePropria: true, contasPixIds: [] }
})

let mcpai: typeof import('./mcpai')
before(async () => {
  mcpai = await import('./mcpai')
})

async function pixLidos(): Promise<string[]> {
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => mcpFalso(init)) as typeof fetch
  const r = await mcpai.buscarPixRecebidos(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj: CNPJ })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return r.ok ? r.transacoes.map(t => t.transacaoId).sort() : []
}

test('PIX com id liberado e chave própria traz a conta do CNPJ do grupo e a liberada', async () => {
  credencial = { ...credencial, contasPixIds: ['conta-outra'] }
  assert.deepEqual(await pixLidos(), ['pix-grupo', 'pix-outra'])
})

test('PIX sem nenhuma conta liberada traz só a conta do CNPJ do grupo', async () => {
  assert.deepEqual(await pixLidos(), ['pix-grupo'])
  assert.deepEqual(contasLidas, ['conta-grupo'])
})

test('PIX com id gravado mas sem chave própria (chave global) ignora o id', async () => {
  credencial = { ...credencial, chavePropria: false, contasPixIds: ['conta-outra'] }
  assert.deepEqual(await pixLidos(), ['pix-grupo'])
  assert.deepEqual(contasLidas, ['conta-grupo'])
})

test('id liberado que o mcp.ai não lista é ignorado, sem erro', async () => {
  credencial = { ...credencial, contasPixIds: ['conta-que-nao-existe'] }
  assert.deepEqual(await pixLidos(), ['pix-grupo'])
})

test('Despesas não lê a conta liberada para o PIX, mesmo com o banco dela liberado em Despesas', async () => {
  credencial = { ...credencial, contasPixIds: ['conta-outra'] }
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => mcpFalso(init)) as typeof fetch
  const liberadas = [{ banco: 'Banco A', contaId: null, inicioEm: null }, { banco: 'Banco B', contaId: null, inicioEm: null }]
  const r = await mcpai.buscarSaidasOpenFinance(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj: CNPJ }, liberadas)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(r.ok ? r.transacoes.map(t => t.transacaoId) : [], ['saida-grupo'])
  assert.deepEqual(contasLidas, ['conta-grupo'])
})

test('PIX com id da credencial traz a conta corrente dela; poupança, conta de pagamento e cartão da mesma credencial ficam de fora', async () => {
  credencial = { ...credencial, contasPixIds: ['cred-x'] }
  assert.deepEqual(await pixLidos(), ['pix-grupo', 'pix-x'])
  assert.deepEqual(contasLidas.sort(), ['conta-grupo', 'conta-x-corrente'])
})

test('PIX com id da credencial mas sem chave própria (chave global) ignora o id', async () => {
  credencial = { ...credencial, chavePropria: false, contasPixIds: ['cred-x'] }
  assert.deepEqual(await pixLidos(), ['pix-grupo'])
  assert.deepEqual(contasLidas, ['conta-grupo'])
})

test('id de credencial que o mcp.ai não lista é ignorado, sem erro', async () => {
  credencial = { ...credencial, contasPixIds: ['cred-que-nao-existe'] }
  assert.deepEqual(await pixLidos(), ['pix-grupo'])
})

test('Despesas não lê a conta de uma credencial liberada para o PIX', async () => {
  credencial = { ...credencial, contasPixIds: ['cred-x'] }
  globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => mcpFalso(init)) as typeof fetch
  const r = await mcpai.buscarSaidasOpenFinance(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj: CNPJ }, [{ banco: 'Banco A', contaId: null, inicioEm: null }, { banco: 'Banco X', contaId: null, inicioEm: null }])
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(contasLidas, ['conta-grupo'])
})

// Os casos abaixo usam o mcp.ai falso compartilhado (src/test/mcpai-falso.ts); os de cima seguem como estavam.
let instalado: ReturnType<typeof instalarMcpaiFalso> | undefined
afterEach(() => { instalado?.restaurar(); instalado = undefined })

const CONTA_DO_GRUPO_PIX = { id: 'conta-grupo', item_id: 'cred-grupo', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', taxNumber: CNPJ, name: 'A' }
const RECEBIDO_NO_PERIODO = { id: 'tx-1', date: '2026-09-02T12:00:00.000Z', amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'PIX recebido' }
const pix = () => mcpai.buscarPixRecebidos(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj: CNPJ })
const linhasDoLog = (log: ReturnType<typeof mock.method<Console, 'log'>>) => log.mock.calls.map(c => c.arguments.join(' '))
const etapasDoLog = (log: ReturnType<typeof mock.method<Console, 'log'>>) => linhasDoLog(log).map(l => l.match(/etapa=(\w+)/)?.[1])

test('PIX: lista BANK recusada devolve a frase de reserva, sem a URL que o mcp.ai devolveu', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: { recusa: `token ${URL_FALSA} recusado` } } })
  assert.deepEqual(await pix(), { ok: false, erro: 'Erro ao buscar contas no mcp.ai' })
})

test('PIX: lista BANK sem conteúdo devolve a frase de resposta inesperada ao listar contas', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'sem-conteudo' } })
  assert.deepEqual(await pix(), { ok: false, erro: 'Resposta inesperada do mcp.ai ao listar contas' })
})

test('PIX: lista BANK que não é JSON devolve a mensagem do erro de leitura, como hoje', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'json-invalido' } })
  let mensagem = ''
  try { JSON.parse('resposta fora do formato') } catch (e) { mensagem = (e as Error).message }
  assert.deepEqual(await pix(), { ok: false, erro: mensagem })
})

test('PIX: lista com o texto null devolve a mesma mensagem de hoje, o erro de ler results', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: { texto: 'null' } } })
  assert.deepEqual(await pix(), { ok: false, erro: "Cannot read properties of null (reading 'results')" })
})

test('PIX: sessão recusada devolve a frase de reserva, sem a URL do mcp.ai, e não lista as contas', async () => {
  instalado = instalarMcpaiFalso({ initialize: { recusa: `token ${URL_FALSA} recusado` } })
  assert.deepEqual(await pix(), { ok: false, erro: 'Erro ao iniciar sessão com mcp.ai' })
  assert.deepEqual(instalado.chamadas.map(c => c.metodo), ['initialize'])
})

test('PIX: o log segue a ordem de hoje e leva origem=pix', async () => {
  instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO_PIX] }, cartoes: { lancamentos: [RECEBIDO_NO_PERIODO] } })
  const log = mock.method(console, 'log', () => {})
  try {
    const r = await pix()
    assert.equal(r.ok, true, r.ok ? '' : r.erro)
    assert.deepEqual(etapasDoLog(log), ['inicio', 'initialize', 'listar_contas', 'contas_do_grupo', 'conta', 'fim'])
    assert.ok(linhasDoLog(log).every(l => l.includes('origem=pix')))
  } finally {
    log.mock.restore()
  }
})

test('PIX: lista que não é JSON sai como falhou, com a mensagem do erro de leitura no log', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'json-invalido' } })
  let mensagem = ''
  try { JSON.parse('resposta fora do formato') } catch (e) { mensagem = (e as Error).message }
  const log = mock.method(console, 'log', () => {})
  try {
    await pix()
    const falhou = linhasDoLog(log).filter(l => l.includes('etapa=falhou'))
    assert.equal(falhou.length, 1)
    assert.ok(falhou[0].endsWith(`erro=${mensagem.slice(0, 120)}`), falhou[0])
  } finally {
    log.mock.restore()
  }
})

test('despesas: a lista recusada devolve a frase de reserva, sem a URL, e o log leva origem=despesas', async () => {
  instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO_PIX] }, lista: { BANK: { recusa: `token ${URL_FALSA} recusado` } } })
  const log = mock.method(console, 'log', () => {})
  try {
    const r = await mcpai.buscarSaidasOpenFinance(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj: CNPJ }, [])
    assert.deepEqual(r, { ok: false, erro: 'Erro ao buscar contas no mcp.ai' })
    assert.deepEqual(etapasDoLog(log), ['inicio', 'initialize', 'listar_contas'])
    assert.ok(linhasDoLog(log).every(l => l.includes('origem=despesas')))
    assert.ok(!linhasDoLog(log).some(l => l.includes(URL_FALSA)))
  } finally {
    log.mock.restore()
  }
})
