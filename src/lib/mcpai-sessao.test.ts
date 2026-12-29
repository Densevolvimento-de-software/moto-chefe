// Saldos e cartões abrem a sessão e listam as contas pelo mesmo caminho do PIX e das Despesas. Aqui, só a fronteira
// de fora (fetch e credencial) é falsa: prova a frase de cada recusa da sessão e o tipo de conta que cada leitor pede.
import { afterEach, before, mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as esperar } from 'node:timers/promises'
import { instalarMcpaiFalso, type CenarioMcpai } from '../test/mcpai-falso'

const CNPJ = '00000000000191'
const GRUPO = { id: 'grupo-falso', cnpjs: [{ cnpj: CNPJ, ativo: true }] }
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
  ['saldos', () => mcpai.buscarSaldosBancarios(GRUPO, () => {})],
  ['cartões', () => mcpai.buscarFaturasCartao(GRUPO)],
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
  await mcpai.buscarSaldosBancarios(GRUPO, () => {})
  assert.deepEqual(chamadas.filter(c => c.tipo).map(c => c.tipo), ['BANK'])
  chamadas = []
  await mcpai.buscarFaturasCartao(GRUPO)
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
    assert.deepEqual(await mcpai.buscarFaturasCartao(GRUPO), { ok: false, erro: frase })
  })
}

test('cartões: a lista BANK recusada não pede o CREDIT', async () => {
  instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO], CREDIT: [] }, lista: { BANK: { recusa: 'limite diário' } } })
  await mcpai.buscarFaturasCartao(GRUPO)
  assert.deepEqual(instalado.chamadas.filter(c => c.tipo).map(c => c.tipo), ['BANK'])
})

test('cartões: resposta sem linha de dados sai com a exceção de leitura de hoje (o texto cru é o débito do D1)', async () => {
  instalado = instalarMcpaiFalso({ lista: { BANK: 'sem-sse' } })
  assert.deepEqual(await mcpai.buscarFaturasCartao(GRUPO), { ok: false, erro: 'Resposta do mcp.ai sem payload SSE' })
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
  const r = await mcpai.buscarFaturasCartao(GRUPO)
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
const bancos = () => mcpai.buscarSaldosBancarios(GRUPO, () => {})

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
  instalado = instalarMcpaiFalso({ contas: { BANK: [CONTA_DO_GRUPO] }, saldos: [{ account_id: 'conta-1', balance: { balance: '10.00' } }] })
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

// Saldo conta por conta (#1098): uma conta que não responde ou falha não derruba as outras.
const corrente = (n: number) => ({ id: `id-conta-${n}`, item_id: `item-${n}`, bank: `Banco ${n}`, subtype: 'CHECKING_ACCOUNT', number: `7070${n}-${n}`, taxNumber: CNPJ, name: 'conta' })
const [UMA, DUAS, TRES] = [corrente(1), corrente(2), corrente(3)]
const saldoDe = (id: string, valor: string) => ({ account_id: id, balance: { balance: valor } })
const SALDOS = [saldoDe(UMA.id, '101.11'), saldoDe(DUAS.id, '202.22'), saldoDe(TRES.id, '303.33')]
const SO_A_DUAS_SEM_SALDO = { [UMA.id]: '101.11', [DUAS.id]: null, [TRES.id]: '303.33' }

const PRAZO_CURTO_MS = 200
/** Encolhe só o limite de 15 s do saldo, para o teste não gastar tempo de verdade; os outros limites seguem. */
function encurtarPrazoDoSaldo(t: TestContext) {
  const original = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms: number) => original(ms === 15_000 ? PRAZO_CURTO_MS : ms))
}

/** O prazo do saldo dispara quando o teste mandar; os outros limites seguem os de verdade. */
function prazoDoSaldoNaMao(t: TestContext) {
  const original = AbortSignal.timeout.bind(AbortSignal)
  const controle = new AbortController()
  const pedidos = t.mock.method(AbortSignal, 'timeout', (ms: number) => ms === 15_000 ? controle.signal : original(ms))
  return {
    estourar: () => controle.abort(new DOMException('prazo do teste', 'TimeoutError')),
    criados: () => pedidos.mock.calls.filter(c => c.arguments[0] === 15_000).length,
  }
}

/** Deixa andar tudo o que não depende do relógio. */
const assentar = () => new Promise<void>(resolve => setImmediate(resolve))
/** A vez de cada conta chega por um relógio falso: o espaçamento entre elas não soma tempo à suíte. */
async function semEsperarAVez<T>(t: TestContext, ler: () => Promise<T>): Promise<T> {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const leitura = ler()
  for (let vez = 0; vez < 5; vez++) {
    await assentar()
    t.mock.timers.tick(500)
  }
  return leitura
}

const instalar = (cenario: CenarioMcpai) => { instalado = instalarMcpaiFalso(cenario) }
async function lerSaldos() {
  const tarefas: (() => Promise<void>)[] = []
  const r = await mcpai.buscarSaldosBancarios(GRUPO, tarefa => { tarefas.push(tarefa) })
  if (!r.ok) assert.fail(r.erro)
  const saldos = Object.fromEntries(r.contas.map(c => [c.id, c.saldo?.valor ?? null]))
  const chamadas = instalado?.chamadas ?? []
  const feitas = (ferramenta: string) => chamadas.filter(c => c.ferramenta === ferramenta)
  return { saldos, tarefas, chamadas, feitas }
}
async function rodar(tarefas: (() => Promise<void>)[]) {
  for (const tarefa of tarefas) await tarefa()
}

test('bancos: a conta cujo saldo não responde fica indisponível sozinha, sem force_sync', async t => {
  encurtarPrazoDoSaldo(t)
  instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS, saldoNaoResponde: [DUAS.id] })
  const { saldos, tarefas, feitas } = await semEsperarAVez(t, lerSaldos)
  assert.deepEqual(saldos, SO_A_DUAS_SEM_SALDO)
  await rodar(tarefas)
  assert.deepEqual(feitas('openfinance_force_sync'), [])
})

// Erro JSON-RPC é "respondeu sem saldo" e ganha force_sync; resposta sem a linha `data:` é exceção e não ganha.
for (const [caso, falha, forcadas] of [
  ['erro JSON-RPC', { recusa: 'limite diário' }, [[DUAS.id]]],
  ['resposta sem SSE', 'sem-sse', []],
] as const) {
  test(`bancos: saldo de uma conta com ${caso} não afeta as outras`, async t => {
    instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS, saldoFalha: { [DUAS.id]: falha } })
    const { saldos, tarefas, feitas } = await semEsperarAVez(t, lerSaldos)
    assert.deepEqual(saldos, SO_A_DUAS_SEM_SALDO)
    await rodar(tarefas)
    assert.deepEqual(feitas('openfinance_force_sync').map(c => c.contaIds), forcadas)
  })
}

test('bancos: a sessão de uma conta que não abre não afeta as outras, e ela não ganha force_sync', async t => {
  instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS })
  const doFalso = globalThis.fetch
  let aberturas = 0
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    const corpo = JSON.parse(String(req?.body ?? '{}')) as { id: number; method: string }
    // A 1ª abertura é a da lista; depois vem uma por conta, na ordem das contas.
    if (corpo.method === 'initialize' && ++aberturas === 3) return json({ jsonrpc: '2.0', id: corpo.id, error: { message: 'sessões demais' } })
    return doFalso(alvo, req)
  }) as typeof fetch
  const { saldos, tarefas } = await semEsperarAVez(t, lerSaldos)
  assert.deepEqual(saldos, SO_A_DUAS_SEM_SALDO)
  assert.equal(tarefas.length, 0)
})

test('bancos: resposta com o account_id de outra conta não vira saldo de nenhuma das duas', async t => {
  instalar({
    contas: { BANK: [DUAS, UMA, TRES] },
    saldos: [saldoDe(UMA.id, '101.11'), saldoDe(TRES.id, '303.33')],
    saldoTrocado: { [UMA.id]: saldoDe(DUAS.id, '999.99') },
  })
  const { saldos } = await semEsperarAVez(t, lerSaldos)
  assert.deepEqual(saldos, { [UMA.id]: null, [DUAS.id]: null, [TRES.id]: '303.33' })
})

test('bancos: cada saldo é pedido numa sessão própria, com um id por chamada', async t => {
  instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS })
  const { feitas, chamadas } = await semEsperarAVez(t, lerSaldos)
  const pedidos = feitas('openfinance_get_account_balance')
  assert.deepEqual(pedidos.map(c => c.contaIds).sort(), [[UMA.id], [DUAS.id], [TRES.id]])
  const sessoes = pedidos.map(c => c.sessao)
  assert.equal(new Set(sessoes).size, 3)
  const abertas = chamadas.filter(c => c.metodo === 'initialize').map(c => c.sessao)
  assert.ok(sessoes.every(s => abertas.includes(s)))
})

test('bancos: a conta que respondeu sem saldo ganha force_sync só dela, na sessão dela e depois da resposta', async t => {
  instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: [SALDOS[0], SALDOS[2]] })
  const { tarefas, feitas } = await semEsperarAVez(t, lerSaldos)
  assert.deepEqual(feitas('openfinance_force_sync'), [])
  await rodar(tarefas)
  const forcadas = feitas('openfinance_force_sync')
  assert.deepEqual(forcadas.map(c => c.contaIds), [[DUAS.id]])
  const sessaoDoSaldo = (id: string) => feitas('openfinance_get_account_balance').find(c => c.contaIds?.includes(id))?.sessao
  assert.equal(forcadas[0].sessao, sessaoDoSaldo(DUAS.id))
  assert.notEqual(forcadas[0].sessao, sessaoDoSaldo(UMA.id))
})

test('bancos: abrir a sessão da conta e ler o saldo dividem um prazo só', async t => {
  encurtarPrazoDoSaldo(t)
  instalar({ contas: { BANK: [UMA] }, saldos: SALDOS })
  const doFalso = globalThis.fetch
  // Cada chamada leva 60% do prazo: uma cabe, abrir a sessão e ler o saldo juntas não.
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    await esperar(PRAZO_CURTO_MS * 0.6, undefined, { signal: req?.signal ?? undefined })
    return doFalso(alvo, req)
  }) as typeof fetch
  const { saldos } = await lerSaldos()
  assert.deepEqual(saldos, { [UMA.id]: null })
})

test('bancos: o log diz o banco que ficou sem saldo e por quê, sem URL, id, número, valor nem mensagem do mcp.ai', async t => {
  encurtarPrazoDoSaldo(t)
  const log = t.mock.method(console, 'log', () => {})
  const semNome = { ...corrente(4), bank: null, name: null, marketingName: 'Agência: 0001 | Conta: 00098765-4', number: '00098765-4' }
  instalar({
    contas: { BANK: [UMA, DUAS, TRES, semNome] },
    saldos: SALDOS,
    saldoNaoResponde: [DUAS.id],
    saldoFalha: { [TRES.id]: { recusa: `token ${URL_SEGREDO} recusado` } },
  })
  await semEsperarAVez(t, lerSaldos)
  const linhas = linhasDoLog(log)
  assert.deepEqual(linhas.filter(l => l.includes('etapa=saldo_conta')).map(l => l.replace(/ms=\d+/, 'ms=N')).sort(), [
    '[mcpai-tempo] origem=bancos etapa=saldo_conta banco=Banco 2 ms=N motivo=TimeoutError',
    '[mcpai-tempo] origem=bancos etapa=saldo_conta banco=Banco 3 ms=N motivo=recusa',
    '[mcpai-tempo] origem=bancos etapa=saldo_conta banco=Banco não informado ms=N motivo=sem_saldo',
  ])
  const tudo = linhas.join('\n')
  for (const proibido of [URL_SEGREDO, 'id-conta', '70702-2', '70703-3', '00098765', 'Agência', '101.11', CNPJ]) {
    assert.ok(!tudo.includes(proibido), proibido)
  }
})

test('bancos: cada conta começa meio segundo depois da anterior, e a travada não segura o início nem o saldo das seguintes', { timeout: 5_000 }, async t => {
  const prazo = prazoDoSaldoNaMao(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS, saldoNaoResponde: [UMA.id] })
  const leitura = lerSaldos()
  const pedidas = () => instalado?.chamadas.filter(c => c.ferramenta === 'openfinance_get_account_balance').flatMap(c => c.contaIds)
  const passar = async (ms: number) => { t.mock.timers.tick(ms); await assentar() }
  await passar(0)
  assert.deepEqual(pedidas(), [UMA.id])
  await passar(499)
  assert.deepEqual(pedidas(), [UMA.id])
  await passar(1)
  assert.deepEqual(pedidas(), [UMA.id, DUAS.id])
  await passar(500)
  assert.deepEqual(pedidas(), [UMA.id, DUAS.id, TRES.id])
  // Só agora o prazo acaba: a 2ª e a 3ª já têm o saldo delas, com a 1ª ainda presa.
  prazo.estourar()
  const { saldos } = await leitura
  assert.deepEqual(saldos, { [UMA.id]: null, [DUAS.id]: '202.22', [TRES.id]: '303.33' })
})

test('bancos: o prazo do saldo é um só: quando acaba, a conta que ainda esperava a vez sai sem ser pedida', { timeout: 5_000 }, async t => {
  const prazo = prazoDoSaldoNaMao(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS, saldoNaoResponde: [UMA.id] })
  const leitura = lerSaldos()
  await assentar()
  prazo.estourar()
  const { saldos, tarefas, feitas } = await leitura
  assert.deepEqual(saldos, { [UMA.id]: null, [DUAS.id]: null, [TRES.id]: null })
  assert.deepEqual(feitas('openfinance_get_account_balance').map(c => c.contaIds), [[UMA.id]])
  assert.equal(tarefas.length, 0)
  assert.equal(prazo.criados(), 1)
})

// O formato do aviso de limite do mcp.ai não está documentado: cada caso de limite é um jeito possível de ele chegar.
// O que muda o cenário vale sobre o padrão (três contas, todas com saldo), e é sempre a conta DUAS que fica sem.
const falhaDaDuas = (falha: NonNullable<CenarioMcpai['saldoFalha']>[string]): CenarioMcpai => ({ saldoFalha: { [DUAS.id]: falha } })
for (const [caso, cenario, motivo, forcadas] of [
  ['aviso de limite no conteúdo', falhaDaDuas({ texto: JSON.stringify({ results: [], errors: [{ message: 'Rate Limit exceeded, retry in 2s' }] }) }), 'limite', []],
  ['aviso de limite em warning com results vazio', falhaDaDuas({ texto: JSON.stringify({ total: 0, results: [], warning: '429 too many requests, retry in 2s' }) }), 'limite', []],
  ['aviso de limite em texto solto no lugar do JSON', falhaDaDuas({ texto: 'Error 429: too many requests, retry in 2s' }), 'limite', []],
  ['aviso de limite no erro JSON-RPC', falhaDaDuas({ recusa: `429 em ${URL_SEGREDO}, retry in 2s` }), 'limite', []],
  ['saldo 429.00 ilegível da própria conta', { saldos: [SALDOS[0], { account_id: DUAS.id, balance: '429.00' }, SALDOS[2]] }, 'sem_saldo', [[DUAS.id]]],
  ['saldo 429.00 de outra conta numa resposta trocada', { saldoTrocado: { [DUAS.id]: saldoDe(UMA.id, '429.00') } }, 'sem_saldo', [[DUAS.id]]],
  ['conteúdo que é o JSON null', falhaDaDuas({ texto: 'null' }), 'sem_saldo', [[DUAS.id]]],
] satisfies [string, CenarioMcpai, string, string[][]][]) {
  test(`bancos: ${caso} dá motivo=${motivo}, ${forcadas.length ? 'force_sync só dela' : 'sem force_sync'}, sem nova tentativa e sem o texto no log`, async t => {
    const log = t.mock.method(console, 'log', () => {})
    instalar({ contas: { BANK: [UMA, DUAS, TRES] }, saldos: SALDOS, ...cenario })
    const { saldos, tarefas, feitas } = await semEsperarAVez(t, lerSaldos)
    assert.deepEqual(saldos, SO_A_DUAS_SEM_SALDO)
    await rodar(tarefas)
    assert.deepEqual(feitas('openfinance_force_sync').map(c => c.contaIds), forcadas)
    assert.equal(feitas('openfinance_get_account_balance').length, 3)
    const linhas = linhasDoLog(log)
    assert.deepEqual(linhas.filter(l => l.includes('etapa=saldo_conta')).map(l => l.replace(/ms=\d+/, 'ms=N')), [
      `[mcpai-tempo] origem=bancos etapa=saldo_conta banco=Banco 2 ms=N motivo=${motivo}`,
    ])
    for (const proibido of ['retry in', '429.00', URL_SEGREDO]) assert.ok(!linhas.join('\n').includes(proibido), proibido)
  })
}

test('bancos: saldo legível vale mesmo com aviso de limite na mesma resposta', async () => {
  const texto = JSON.stringify({ results: [saldoDe(UMA.id, '101.11')], warning: '429 rate limit' })
  instalar({ contas: { BANK: [UMA] }, saldoFalha: { [UMA.id]: { texto } } })
  const { saldos } = await lerSaldos()
  assert.deepEqual(saldos, { [UMA.id]: '101.11' })
})

test('bancos: número que só contém 429 não é aviso de limite, e a conta sem saldo segue ganhando force_sync', async () => {
  instalar({ contas: { BANK: [UMA] }, saldoFalha: { [UMA.id]: { texto: JSON.stringify({ results: [], requestId: 'req-14290' }) } } })
  const { tarefas, feitas } = await lerSaldos()
  await rodar(tarefas)
  assert.deepEqual(feitas('openfinance_force_sync').map(c => c.contaIds), [[UMA.id]])
})

test('resposta sem a linha data numa ferramenta: o log diz qual ferramenta foi chamada', async t => {
  const log = t.mock.method(console, 'log', () => {})
  instalar({ contas: { BANK: [UMA] }, saldoFalha: { [UMA.id]: 'sem-sse' } })
  await lerSaldos()
  const linha = linhasDoLog(log).find(l => l.includes('etapa=sem_sse'))
  assert.ok(linha?.includes('chamada=openfinance_get_account_balance'), linha)
})

test('resposta sem a linha data: o log registra status, content-type e tamanho, sem o corpo, e a mensagem é a mesma', async t => {
  const corpo = `<html>Bad gateway ${URL_SEGREDO}</html>`
  globalThis.fetch = (async () => new Response(corpo, { status: 502, headers: { 'content-type': 'text/html; charset=utf-8' } })) as typeof fetch
  const log = t.mock.method(console, 'log', () => {})
  assert.deepEqual(await bancos(), { ok: false, erro: 'Resposta do mcp.ai sem payload SSE' })
  const linhas = linhasDoLog(log)
  assert.ok(linhas.includes(`[mcpai-tempo] etapa=sem_sse chamada=initialize status=502 content_type=text/html bytes=${corpo.length}`), linhas.join('\n'))
  assert.ok(!linhas.join('\n').includes(URL_SEGREDO))
  assert.ok(!linhas.join('\n').includes('Bad gateway'))
})
