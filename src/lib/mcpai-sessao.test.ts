// Saldos e cartões abrem a sessão e listam as contas pelo mesmo caminho do PIX e das Despesas. Aqui, só a fronteira
// de fora (fetch e credencial) é falsa: prova a frase de cada recusa da sessão e o tipo de conta que cada leitor pede.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { instalarMcpaiFalso } from '../test/mcpai-falso'

const CNPJ = '00000000000191'
const URL_SEGREDO = 'https://mcp.invalido.test/mcp'
mock.module('./mcpai-credencial', {
  namedExports: {
    credencialMcpPeloGrupoId: async () => ({ url: URL_SEGREDO, chavePropria: true, contasPixIds: [] }),
  },
})

const json = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)
type Chamada = { method: string; tipo?: string }
let chamadas: Chamada[] = []

function falso(init: (id: number) => Response) {
  globalThis.fetch = (async (_url: string | URL, req?: RequestInit) => {
    const corpo = JSON.parse(String(req?.body ?? '{}')) as { id: number; method: string; params?: { arguments?: { type?: string } } }
    chamadas.push({ method: corpo.method, tipo: corpo.params?.arguments?.type })
    if (corpo.method === 'initialize') return init(corpo.id)
    return json({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify({ results: [] }) }] } })
  }) as typeof fetch
}

const fetchOriginal = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchOriginal; chamadas = [] })

let mcpai: typeof import('./mcpai')
before(async () => { mcpai = await import('./mcpai') })

const LEITORES = [
  ['saldos', () => mcpai.buscarSaldosBancarios({ id: 'grupo-falso', cnpj: CNPJ }, () => {})],
  ['cartões', () => mcpai.buscarFaturasCartao({ id: 'grupo-falso', cnpj: CNPJ })],
] as const

for (const [nome, ler] of LEITORES) {
  test(`${nome}: initialize recusado volta com a frase de reserva, sem a URL do mcp.ai, e nada mais é chamado`, async () => {
    falso(id => json({ jsonrpc: '2.0', id, error: { message: `token ${URL_SEGREDO} recusado` } }))
    assert.deepEqual(await ler(), { ok: false, erro: 'Erro ao iniciar sessão com mcp.ai' })
    assert.deepEqual(chamadas.map(c => c.method), ['initialize'])
  })

  test(`${nome}: initialize sem identificador de sessão recusa com a frase própria`, async () => {
    falso(id => json({ jsonrpc: '2.0', id, result: {} }))
    assert.deepEqual(await ler(), { ok: false, erro: 'mcp.ai não retornou identificador de sessão' })
  })
}

test('saldos pedem só a lista BANK; cartões pedem BANK (para o CNPJ) e depois CREDIT', async () => {
  falso(id => json({ jsonrpc: '2.0', id, result: {} }, 's1'))
  await mcpai.buscarSaldosBancarios({ id: 'grupo-falso', cnpj: CNPJ }, () => {})
  assert.deepEqual(chamadas.filter(c => c.tipo).map(c => c.tipo), ['BANK'])
  chamadas = []
  await mcpai.buscarFaturasCartao({ id: 'grupo-falso', cnpj: CNPJ })
  assert.deepEqual(chamadas.filter(c => c.tipo).map(c => c.tipo), ['BANK', 'CREDIT'])
})

// Os casos de cartões abaixo usam o mcp.ai falso compartilhado (src/test/mcpai-falso.ts); os de cima seguem como estavam.
let instalado: ReturnType<typeof instalarMcpaiFalso> | undefined
afterEach(() => { instalado?.restaurar(); instalado = undefined })

const CONTA_DO_GRUPO = { id: 'conta-1', item_id: 'cred-1', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', number: '1111-1', taxNumber: CNPJ, name: 'A' }

for (const [caso, lista, frase] of [
  ['a lista BANK recusa', { BANK: { recusa: `token ${URL_SEGREDO} recusado` } }, 'Não foi possível identificar as conexões do grupo'],
  ['a lista BANK vem sem conteúdo', { BANK: 'sem-conteudo' }, 'Não foi possível identificar as conexões do grupo'],
  ['a lista BANK não é JSON', { BANK: 'json-invalido' }, 'Não foi possível identificar as conexões do grupo'],
  ['a lista CREDIT recusa', { BANK: 'ok', CREDIT: { recusa: `token ${URL_SEGREDO} recusado` } }, 'Erro ao buscar os cartões no mcp.ai'],
  ['a lista CREDIT vem sem conteúdo', { BANK: 'ok', CREDIT: 'sem-conteudo' }, 'Erro ao buscar os cartões no mcp.ai'],
  ['a lista CREDIT não é JSON', { BANK: 'ok', CREDIT: 'json-invalido' }, 'Erro ao buscar os cartões no mcp.ai'],
  ['a lista BANK é o texto null', { BANK: { texto: 'null' } }, 'Não foi possível identificar as conexões do grupo'],
  ['a lista CREDIT é o texto null', { BANK: 'ok', CREDIT: { texto: 'null' } }, 'Erro ao buscar os cartões no mcp.ai'],
] as const) {
  test(`cartões: quando ${caso}, volta a frase de quem falhou, sem a resposta do mcp.ai`, async () => {
    instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO], CREDIT: [] }, lista })
    assert.deepEqual(await mcpai.buscarFaturasCartao({ id: 'grupo-falso', cnpj: CNPJ }), { ok: false, erro: frase })
  })
}

test('cartões: a lista BANK recusada não pede o CREDIT', async () => {
  instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO], CREDIT: [] }, lista: { BANK: { recusa: 'limite diário' } } })
  await mcpai.buscarFaturasCartao({ id: 'grupo-falso', cnpj: CNPJ })
  assert.deepEqual(instalado.chamadas.filter(c => c.tipo).map(c => c.tipo), ['BANK'])
})

test('cartões: resposta sem linha de dados sai com a exceção de leitura de hoje (o texto cru é o débito do D1)', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'sem-sse' } })
  assert.deepEqual(await mcpai.buscarFaturasCartao({ id: 'grupo-falso', cnpj: CNPJ }), { ok: false, erro: 'Resposta do mcp.ai sem payload SSE' })
})

test('cartões: só entra o CREDIT da conexão do CNPJ do grupo, com os campos do cartão e a ordem de chamadas', async () => {
  instalado = instalarMcpaiFalso({
    contas: {
      BANK: [CONTA_DO_GRUPO],
      CREDIT: [
        { account_id: 'cartao-do-grupo', item_id: 'cred-1', bank: 'Banco A', number: '4000', name: 'Cartão A', creditData: { creditLimit: '1000.50', usedAmount: '200' } },
        { account_id: 'cartao-de-outro', item_id: 'cred-outro', bank: 'Banco B', number: '5000', name: 'Cartão B' },
      ],
    },
  })
  const r = await mcpai.buscarFaturasCartao({ id: 'grupo-falso', cnpj: CNPJ })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  assert.deepEqual(r.ok ? r.cartoes.map(c => ({ accountId: c.accountId, banco: c.banco, nome: c.nome, final: c.final, limite: c.limite, usado: c.usado })) : [], [
    { accountId: 'cartao-do-grupo', banco: 'Banco A', nome: 'Cartão A', final: '4000', limite: 1000.5, usado: 200 },
  ])
  assert.deepEqual(instalado.chamadas.filter(c => c.ferramenta).map(c => c.ferramenta), [
    'openfinance_list_accounts', 'openfinance_list_accounts', 'openfinance_list_credit_card_bills', 'openfinance_list_transactions',
  ])
})

const POUPANCA_DO_GRUPO = { id: 'poup-1', item_id: 'cred-1', bank: 'Banco A', subtype: 'SAVINGS_ACCOUNT', number: '3333-3', taxNumber: CNPJ, name: 'A' }
const CONTA_DE_OUTRO_CNPJ = { id: 'conta-outra', item_id: 'cred-outro', bank: 'Banco B', subtype: 'CHECKING_ACCOUNT', number: '2222-2', taxNumber: '99999999000199', name: 'B' }
const bancos = () => mcpai.buscarSaldosBancarios({ id: 'grupo-falso', cnpj: CNPJ }, () => {})

test('bancos: só a conta corrente do CNPJ do grupo, com banco, número e saldo ao vivo', async () => {
  instalado = instalarMcpaiFalso({
    contas: { BANK: [CONTA_DO_GRUPO, POUPANCA_DO_GRUPO, CONTA_DE_OUTRO_CNPJ] },
    saldos: [{ account_id: 'conta-1', balance: { balance: '10.00' }, realtime: true }],
  })
  assert.deepEqual(await bancos(), {
    ok: true,
    contas: [{ id: 'conta-1', banco: 'Banco A', tipo: 'corrente', numero: '1111-1', saldo: { valor: '10.00', tempoReal: true, atualizadoEm: null } }],
    contasDeOutroCnpj: [],
  })
})

test('bancos: lista BANK recusada devolve a frase de reserva, sem a URL do mcp.ai, e o log não a leva', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: { recusa: `token ${URL_SEGREDO} recusado` } } })
  const log = mock.method(console, 'log', () => {})
  try {
    assert.deepEqual(await bancos(), { ok: false, erro: 'Erro ao buscar contas no mcp.ai' })
    assert.ok(!linhasDoLog(log).some(l => l.includes(URL_SEGREDO)))
  } finally {
    log.mock.restore()
  }
})

test('bancos: lista BANK sem conteúdo devolve a frase de resposta inesperada', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'sem-conteudo' } })
  assert.deepEqual(await bancos(), { ok: false, erro: 'Resposta inesperada do mcp.ai' })
})

test('bancos: lista BANK que não é JSON devolve a mensagem do erro de leitura, como hoje', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'json-invalido' } })
  let mensagem = ''
  try { JSON.parse('resposta fora do formato') } catch (e) { mensagem = (e as Error).message }
  assert.deepEqual(await bancos(), { ok: false, erro: mensagem })
})

function linhasDoLog(log: ReturnType<typeof mock.method<Console, 'log'>>): string[] {
  return log.mock.calls.map(c => c.arguments.join(' '))
}

test('bancos: o log segue a ordem de hoje e leva origem=bancos em cada etapa', async () => {
  instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO] } })
  const log = mock.method(console, 'log', () => {})
  try {
    await bancos()
    const linhas = linhasDoLog(log)
    assert.deepEqual(linhas.map(l => l.match(/etapa=(\w+)/)?.[1]), ['inicio', 'initialize', 'listar_contas', 'saldo_ao_vivo', 'fim'])
    assert.ok(linhas.every(l => l.includes('origem=bancos')))
  } finally {
    log.mock.restore()
  }
})

test('bancos: lista que não é JSON é registrada no log como SyntaxError, na etapa falhou', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'json-invalido' } })
  const log = mock.method(console, 'log', () => {})
  try {
    await bancos()
    const falhou = linhasDoLog(log).filter(l => l.includes('etapa=falhou'))
    assert.equal(falhou.length, 1)
    assert.match(falhou[0], /^\[mcpai-tempo\] origem=bancos etapa=falhou total_ms=\d+ erro=SyntaxError$/)
  } finally {
    log.mock.restore()
  }
})

test('bancos: lista com o texto null devolve a mesma mensagem de hoje, e o log leva erro=TypeError', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: { texto: 'null' } } })
  const log = mock.method(console, 'log', () => {})
  try {
    assert.deepEqual(await bancos(), { ok: false, erro: "Cannot read properties of null (reading 'results')" })
    const falhou = linhasDoLog(log).filter(l => l.includes('etapa=falhou'))
    assert.match(falhou[0], /^\[mcpai-tempo\] origem=bancos etapa=falhou total_ms=\d+ erro=TypeError$/)
  } finally {
    log.mock.restore()
  }
})
