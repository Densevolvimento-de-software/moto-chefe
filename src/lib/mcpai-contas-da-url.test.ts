// listarContasDaUrl: a leitura única das contas que a URL do mcp.ai traz. O fetch é o mcp.ai falso (a fronteira de
// fora). Prova a ordem das listas, o motivo de cada falha, a exceção que sobe e o que vai para o log. A regra de
// cada leitor (filtro, rótulo, frase da tela) fica no leitor e nos testes dele.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { instalarMcpaiFalso } from '../test/mcpai-falso'

const URL_FALSA = 'https://mcp.invalido.test/mcp/segredo-ficticio'
const BANK = [
  { id: 'conta-1', item_id: 'cred-1', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', number: '1111-1', taxNumber: '00000000000191', name: 'A' },
]
const CREDIT = [
  { account_id: 'cartao-1', item_id: 'cred-1', bank: 'Banco A', subtype: 'CREDIT_CARD', number: '4000', name: 'Cartão A' },
]

let mcpai: typeof import('./mcpai')
before(async () => { mcpai = await import('./mcpai') })

let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
afterEach(() => { falso?.restaurar(); falso = undefined })

const tiposPedidos = () => (falso?.chamadas ?? []).filter(c => c.tipo).map(c => c.tipo)

test('lê BANK e depois CREDIT, nessa ordem; o id do cartão é o account_id', async () => {
  falso = instalarMcpaiFalso({ contas: { BANK, CREDIT } })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK', 'CREDIT'])
  assert.equal(r.ok, true, r.ok ? '' : r.motivo)
  assert.deepEqual(tiposPedidos(), ['BANK', 'CREDIT'])
  assert.deepEqual(r.ok ? r.contas.map(c => [c.tipo, c.id, c.item_id]) : [], [['BANK', 'conta-1', 'cred-1'], ['CREDIT', 'cartao-1', 'cred-1']])
})

test('devolve o identificador de sessão do initialize, para as leituras seguintes', async () => {
  falso = instalarMcpaiFalso({ contas: { BANK } })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'])
  assert.equal(r.ok && r.sessionId, 's1')
})

test('BANK recusado: devolve o motivo com a frase de reserva, sem a URL que o mcp.ai devolveu, e não pede o CREDIT', async () => {
  falso = instalarMcpaiFalso({ contas: { BANK, CREDIT }, lista: { BANK: { recusa: `falhou em ${URL_FALSA}` } } })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK', 'CREDIT'])
  assert.deepEqual(r, { ok: false, motivo: 'recusa', tipo: 'BANK', erro: 'Erro ao buscar contas no mcp.ai' })
  assert.deepEqual(tiposPedidos(), ['BANK'])
})

for (const [resposta, motivo] of [['sem-conteudo', 'sem_conteudo'], ['json-invalido', 'json_invalido']] as const) {
  test(`CREDIT com resposta ${resposta}: devolve o motivo ${motivo} no tipo CREDIT`, async () => {
    falso = instalarMcpaiFalso({ contas: { BANK }, lista: { CREDIT: resposta } })
    const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK', 'CREDIT'])
    assert.equal(r.ok, false)
    if (r.ok) return
    assert.equal(r.motivo, motivo)
    assert.equal('tipo' in r && r.tipo, 'CREDIT')
  })
}

test('resposta que não é JSON guarda o erro de leitura (causa), para quem precisa relançá-lo', async () => {
  falso = instalarMcpaiFalso({ lista: { BANK: 'json-invalido' } })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'])
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.equal(r.motivo, 'json_invalido')
  assert.ok('causa' in r && r.causa instanceof SyntaxError)
})

for (const texto of ['false', '0', '"texto"', 'true']) {
  test(`lista com o texto ${texto} (JSON que não é objeto, sem results): lista vazia, sem erro`, async () => {
    falso = instalarMcpaiFalso({ lista: { BANK: { texto } } })
    const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'])
    assert.equal(r.ok, true, r.ok ? '' : r.motivo)
    assert.deepEqual(r.ok ? r.contas : null, [])
  })
}

test('lista com o texto null: a causa é o mesmo TypeError que a base lançava ao ler results', async () => {
  falso = instalarMcpaiFalso({ lista: { BANK: { texto: 'null' } } })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'])
  assert.equal(r.ok ? '' : r.motivo, 'json_invalido')
  const causa = r.ok ? undefined : 'causa' in r ? r.causa : undefined
  assert.ok(causa instanceof TypeError)
  assert.equal(causa.message, "Cannot read properties of null (reading 'results')")
})

test('initialize recusado: devolve o motivo sessao com a frase de reserva, sem a URL do mcp.ai, e não lista nada', async () => {
  falso = instalarMcpaiFalso({ initialize: { recusa: `token ${URL_FALSA} recusado` } })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK', 'CREDIT'])
  assert.deepEqual(r, { ok: false, motivo: 'sessao', erro: 'Erro ao iniciar sessão com mcp.ai' })
  assert.deepEqual(falso.chamadas.map(c => c.metodo), ['initialize'])
})

test('initialize sem identificador de sessão: motivo sessao com a frase própria', async () => {
  falso = instalarMcpaiFalso({ initialize: 'sem-sessao' })
  const r = await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'])
  assert.deepEqual(r, { ok: false, motivo: 'sessao', erro: 'mcp.ai não retornou identificador de sessão' })
})

test('tempo limite do initialize estourado: a exceção sobe, sem virar motivo', async () => {
  falso = instalarMcpaiFalso({ demora: 'initialize' })
  await assert.rejects(mcpai.listarContasDaUrl(URL_FALSA, ['BANK'], { tempo: { initialize: 20 } }), { name: 'TimeoutError' })
})

test('tempo limite da lista estourado: a exceção sobe, sem virar motivo', async () => {
  falso = instalarMcpaiFalso({ demora: 'lista' })
  await assert.rejects(mcpai.listarContasDaUrl(URL_FALSA, ['BANK'], { tempo: { lista: 20 } }), { name: 'TimeoutError' })
})

test('com origem, loga o initialize e o listar_contas; sem origem, não loga nada', async () => {
  falso = instalarMcpaiFalso({ contas: { BANK } })
  const log = mock.method(console, 'log', () => {})
  try {
    await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'], { origem: 'bancos' })
    const linhas = log.mock.calls.map(c => c.arguments.join(' '))
    assert.equal(linhas.length, 2)
    assert.match(linhas[0], /^\[mcpai-tempo\] origem=bancos etapa=initialize ms=\d+$/)
    assert.match(linhas[1], /^\[mcpai-tempo\] origem=bancos etapa=listar_contas ms=\d+ bytes=\d+$/)
    log.mock.resetCalls()
    await mcpai.listarContasDaUrl(URL_FALSA, ['BANK'])
    assert.equal(log.mock.callCount(), 0)
  } finally {
    log.mock.restore()
  }
})
