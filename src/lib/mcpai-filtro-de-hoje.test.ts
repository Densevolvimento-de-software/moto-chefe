// Característica do que PIX e Despesas leem hoje, conta a conta (#634, PR 4a-1): o mcp.ai falso só na fronteira (fetch) e a
// credencial do grupo. Prova o resultado do sync (quais contas ele lê, o que entra, o que fica pulado), não a regra isolada:
// vale antes e depois de a decisão sair do `mcpai.ts` para uma função própria.
import { afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { instalarMcpaiFalso, type CenarioMcpai } from '../test/mcpai-falso'

const CNPJ = '00000000000191'
const OUTRO_CNPJ = '99999999000199'
const PERIODO = { inicio: new Date('2026-08-01T03:00:00.000Z'), fim: new Date('2026-09-30T02:59:59.000Z') }
// Meia-noite de Brasília: a saída 'antes-' é de 31/08 e a 'depois-' de 02/09.
const INICIO = new Date('2026-09-01T03:00:00.000Z')
const INICIO_TARDE = new Date('2026-09-03T03:00:00.000Z')

let credencial = { url: 'https://mcp.invalido.test/mcp', chavePropria: true, contasPixIds: [] as string[] }
mock.module('./mcpai-credencial', {
  namedExports: { credencialMcpPeloGrupoId: async () => credencial },
})

const conta = (id: string, o: { bank?: string; titular?: string; subtype?: string; item?: string } = {}) => ({
  id,
  item_id: o.item ?? `cred-${id}`,
  bank: o.bank ?? 'Banco A',
  subtype: o.subtype ?? 'CHECKING_ACCOUNT',
  name: id,
  number: '0000',
  taxNumber: o.titular ?? CNPJ,
})

const extrato = (id: string) => [
  { id: `pix-${id}`, date: '2026-09-02T12:00:00.000Z', amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'recebido' },
  { id: `antes-${id}`, date: '2026-08-31T12:00:00.000Z', amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'saiu' },
  { id: `depois-${id}`, date: '2026-09-02T12:00:00.000Z', amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'saiu' },
]

const CONTAS = [
  conta('c-cnpj'),
  conta('c-cnpj-poupanca', { subtype: 'SAVINGS_ACCOUNT' }),
  conta('c-cnpj-outro-banco', { bank: 'Banco C' }),
  conta('c-outro-id', { bank: 'Banco B', titular: OUTRO_CNPJ }),
  conta('c-outro-solta', { bank: 'Banco B', titular: OUTRO_CNPJ }),
  conta('c-cred-corrente', { bank: 'Banco X', titular: OUTRO_CNPJ, item: 'cred-x' }),
  conta('c-cred-poupanca', { bank: 'Banco X', titular: OUTRO_CNPJ, item: 'cred-x', subtype: 'SAVINGS_ACCOUNT' }),
  { ...conta('c-sem-titular'), taxNumber: undefined },
]

let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
afterEach(() => {
  falso?.restaurar()
  falso = undefined
  credencial = { url: 'https://mcp.invalido.test/mcp', chavePropria: true, contasPixIds: [] }
})

let mcpai: typeof import('./mcpai')
let CNPJ_DA_LISTA = ''
let BANCO_DA_LISTA = ''
before(async () => {
  mcpai = await import('./mcpai')
  // O par vem da lista do código na hora do teste: nenhum dado de cliente é copiado para cá.
  const [[cnpj, [banco]]] = Object.entries(mcpai.BANCOS_FORA_DO_PIX_POR_CNPJ)
  CNPJ_DA_LISTA = cnpj
  BANCO_DA_LISTA = banco
})

// Conta cujo extrato o mcp.ai respondeu vazio e suspeito na página 1: o sync a pula.
function instalar(contas: unknown[], puladas: string[] = []) {
  const cenario: CenarioMcpai = { contas: { BANK: contas }, extratos: Object.fromEntries(contas.map(c => [(c as { id: string }).id, extrato((c as { id: string }).id)])) }
  falso = instalarMcpaiFalso(cenario)
  const sobre = globalThis.fetch
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    const corpo = JSON.parse(String(req?.body ?? '{}')) as { id: number; params?: { name?: string; arguments?: { account_id?: string } } }
    if (corpo.params?.name === 'openfinance_list_transactions' && puladas.includes(corpo.params.arguments?.account_id ?? '')) {
      const payload = { total: 0, totalPages: 1, results: [], warning: 'incidente do provedor' }
      return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })}\n\n`)
    }
    return sobre(alvo, req)
  }) as typeof fetch
}

const lidas = () => (falso?.chamadas ?? [])
  .filter(c => c.ferramenta === 'openfinance_list_transactions')
  .flatMap(c => c.contaIds ?? [])
  .sort()

async function pix(cnpj = CNPJ) {
  const r = await mcpai.buscarPixRecebidos(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return r.ok ? { ids: r.transacoes.map(t => t.transacaoId).sort(), puladas: r.contasPuladas } : { ids: [], puladas: [] }
}

async function despesas(liberadas: { banco: string; contaId: string | null; inicioEm: Date | null }[], cnpj = CNPJ) {
  const r = await mcpai.buscarSaidasOpenFinance(PERIODO.inicio, PERIODO.fim, { id: 'grupo-falso', cnpj }, liberadas)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return r.ok ? { ids: r.transacoes.map(t => t.transacaoId).sort(), puladas: r.contasPuladas } : { ids: [], puladas: [] }
}

const pixDe = (...contas: string[]) => contas.map(c => `pix-${c}`).sort()

// ─── PIX ─────────────────────────────────────────────────────────────────────

test('PIX: com chave própria entram as contas do CNPJ do grupo, a liberada por id e a corrente da credencial liberada', async () => {
  credencial = { ...credencial, contasPixIds: ['c-outro-id', 'cred-x'] }
  instalar(CONTAS)
  assert.deepEqual((await pix()).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco', 'c-outro-id', 'c-cred-corrente'))
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco', 'c-cred-corrente', 'c-outro-id'])
})

test('PIX: sem chave própria os ids gravados não valem e entram só as contas do CNPJ do grupo', async () => {
  credencial = { ...credencial, chavePropria: false, contasPixIds: ['c-outro-id', 'cred-x'] }
  instalar(CONTAS)
  assert.deepEqual((await pix()).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco'))
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('PIX: grupo sem CNPJ único (vazio) traz só as contas liberadas por id', async () => {
  credencial = { ...credencial, contasPixIds: ['c-outro-id', 'cred-x'] }
  instalar(CONTAS)
  assert.deepEqual((await pix('')).ids, pixDe('c-outro-id', 'c-cred-corrente'))
  assert.deepEqual(lidas(), ['c-cred-corrente', 'c-outro-id'])
})

test('PIX: o CNPJ do grupo com pontuação casa com o titular só em dígitos', async () => {
  instalar(CONTAS)
  assert.deepEqual((await pix('00.000.000/0001-91')).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco'))
})

test('PIX: id da conta liberado numa poupança do CNPJ do grupo ou da credencial não a traz', async () => {
  credencial = { ...credencial, contasPixIds: ['c-cnpj-poupanca', 'c-cred-poupanca'] }
  instalar(CONTAS)
  assert.deepEqual((await pix()).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco'))
})

test('PIX: a conta do CNPJ cujo banco está na lista fixa é lida, mas o PIX dela fica de fora', async () => {
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA }), conta('c-fora-da-lista', { bank: 'Banco C', titular: CNPJ_DA_LISTA })])
  assert.deepEqual((await pix(CNPJ_DA_LISTA)).ids, pixDe('c-fora-da-lista'))
  assert.deepEqual(lidas(), ['c-fora-da-lista', 'c-na-lista'])
})

test('PIX: conta pulada do banco da lista fixa não aparece entre as puladas; a de outro banco aparece', async () => {
  instalar(
    [conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA }), conta('c-fora-da-lista', { bank: 'Banco C', titular: CNPJ_DA_LISTA })],
    ['c-na-lista', 'c-fora-da-lista'],
  )
  assert.deepEqual((await pix(CNPJ_DA_LISTA)).puladas, ['Banco C'])
})

test('PIX: sem a lista fixa para o CNPJ do grupo, o banco que está nela em outro grupo entra', async () => {
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA })])
  assert.deepEqual((await pix()).ids, pixDe('c-na-lista'))
})

// ─── Despesas ────────────────────────────────────────────────────────────────

const PORBANCO_A = { banco: 'Banco A', contaId: null, inicioEm: null }

test('Despesas: linha por banco sem início traz as saídas das contas do CNPJ daquele banco, inteiras', async () => {
  instalar(CONTAS)
  const r = await despesas([PORBANCO_A])
  assert.deepEqual(r.ids, ['antes-c-cnpj', 'depois-c-cnpj'])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('Despesas: linha por banco com início traz só as saídas a partir do início', async () => {
  instalar(CONTAS)
  assert.deepEqual((await despesas([{ ...PORBANCO_A, inicioEm: INICIO }])).ids, ['depois-c-cnpj'])
})

test('Despesas: linha por conta de outro CNPJ, com chave própria, traz a conta pelo início da linha', async () => {
  instalar(CONTAS)
  const r = await despesas([{ banco: 'Banco B', contaId: 'c-outro-id', inicioEm: INICIO }])
  assert.deepEqual(r.ids, ['depois-c-outro-id'])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco', 'c-outro-id'])
})

test('Despesas: sem chave própria a conta de outro CNPJ liberada por id nem é lida', async () => {
  credencial = { ...credencial, chavePropria: false }
  instalar(CONTAS)
  const r = await despesas([{ banco: 'Banco B', contaId: 'c-outro-id', inicioEm: null }])
  assert.deepEqual(r.ids, [])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('Despesas: a linha por banco não traz a conta de outro CNPJ do mesmo banco', async () => {
  instalar(CONTAS)
  assert.deepEqual((await despesas([{ banco: 'Banco B', contaId: null, inicioEm: null }])).ids, [])
})

test('Despesas: id de credencial liberado no PIX não faz a conta ser lida em Despesas', async () => {
  credencial = { ...credencial, contasPixIds: ['cred-x'] }
  instalar(CONTAS)
  assert.deepEqual((await despesas([{ banco: 'Banco X', contaId: null, inicioEm: null }])).ids, [])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('Despesas: a lista fixa do PIX não vale; a conta do banco da lista entra pela linha por banco', async () => {
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA })])
  assert.deepEqual((await despesas([{ banco: BANCO_DA_LISTA, contaId: null, inicioEm: null }], CNPJ_DA_LISTA)).ids, ['antes-c-na-lista', 'depois-c-na-lista'])
})

test('Despesas: grupo sem CNPJ único (vazio) não traz conta pela linha por banco, só pela linha por conta', async () => {
  instalar(CONTAS)
  const r = await despesas([PORBANCO_A, { banco: 'Banco B', contaId: 'c-outro-id', inicioEm: null }], '')
  assert.deepEqual(r.ids, ['antes-c-outro-id', 'depois-c-outro-id'])
  assert.deepEqual(lidas(), ['c-outro-id'])
})

const porConta = (inicioEm: Date | null) => ({ banco: 'Banco A', contaId: 'c-cnpj', inicioEm })

test('Despesas: conta do CNPJ com linha por banco e por conta vale o menor início', async () => {
  instalar(CONTAS)
  assert.deepEqual((await despesas([{ ...PORBANCO_A, inicioEm: INICIO_TARDE }, porConta(INICIO)])).ids, ['depois-c-cnpj'])
})

test('Despesas: conta do CNPJ com uma linha sem início e outra com início vale desde o começo', async () => {
  instalar(CONTAS)
  assert.deepEqual((await despesas([{ ...PORBANCO_A, inicioEm: INICIO_TARDE }, porConta(null)])).ids, ['antes-c-cnpj', 'depois-c-cnpj'])
})

test('Despesas: conta do CNPJ só com a linha por banco de início tardio não tem saída dentro do período', async () => {
  instalar(CONTAS)
  assert.deepEqual((await despesas([{ ...PORBANCO_A, inicioEm: INICIO_TARDE }])).ids, [])
})

test('Despesas: conta pulada fica entre as puladas com o banco dela, mesmo o da lista fixa do PIX', async () => {
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA })], ['c-na-lista'])
  assert.deepEqual((await despesas([{ banco: BANCO_DA_LISTA, contaId: null, inicioEm: null }], CNPJ_DA_LISTA)).puladas, [BANCO_DA_LISTA])
})
