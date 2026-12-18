// Característica do que PIX e Despesas leem hoje, conta a conta (#634, PR 4a-1): só o mcp.ai é falso (fetch). A credencial (chave
// cifrada, ids liberados) é lida da linha do grupo, no Postgres do `test:db`. Prova o resultado do sync (quais contas ele lê, o
// que entra, o que fica pulado), não a regra isolada: vale antes e depois de a decisão sair do `mcpai.ts` para uma função própria.
import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase } from '@/test/semear-conta'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'
import { formatarCpfCnpj } from '@/lib/documento'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://mcp.invalido.test/global'
const envOriginal = process.env.MCPAI_ENDPOINT_URL
process.env.MCPAI_ENDPOINT_URL = GLOBAL

const PREFIXO = 'OFFILTRO'
const PERIODO = { inicio: new Date('2026-08-01T03:00:00.000Z'), fim: new Date('2026-09-30T02:59:59.000Z') }
// Meia-noite de Brasília: a saída 'antes-' é de 31/08 e a 'depois-' de 02/09.
const INICIO = new Date('2026-09-01T03:00:00.000Z')
const INICIO_TARDE = new Date('2026-09-03T03:00:00.000Z')

let db: typeof import('@/lib/db')['db']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let mcpai: typeof import('./mcpai')
let CNPJ_DA_LISTA = ''
let BANCO_DA_LISTA = ''
const contaIds: string[] = []
before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  mcpai = await import('./mcpai')
  // O par vem da lista do código na hora do teste: nenhum dado de cliente é copiado para cá.
  const [[cnpj, [banco]]] = Object.entries(mcpai.BANCOS_FORA_DO_PIX_POR_CNPJ)
  CNPJ_DA_LISTA = cnpj
  BANCO_DA_LISTA = banco
})

let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
afterEach(() => {
  falso?.restaurar()
  falso = undefined
})
after(async () => {
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  if (contaIds.length > 0) await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

/**
 * Grupo de uma Conta nova, com a credencial do mcp.ai gravada como o cadastro em /admin/grupos grava: `chave` cifrada na linha
 * (nula = sem chave própria, vale a conexão global) e `ids` em `mcpai_contas_pix_ids`. `cnpj` é o do grupo e `outro` o de um
 * titular de fora dele; cada grupo ganha um CNPJ novo porque `cnpjs_grupo` tem índice único (0232).
 */
async function grupo(o: { chave?: string | null; ids?: string[] } = {}) {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj })
  contaIds.push(base.contaId)
  const chave = o.chave === undefined ? `https://mcp.invalido.test/chave-${randomUUID()}` : o.chave
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${chave ? cifrar(chave) : null},
    mcpai_contas_pix_ids = ${sql.param(o.ids ?? [])}::text[] where id = ${base.grupoId}`)
  return { id: base.grupoId, cnpj, outro: cnpjDeTeste(), url: chave ?? GLOBAL }
}
type Grupo = Awaited<ReturnType<typeof grupo>>

const conta = (id: string, o: { titular: string | undefined; bank?: string; subtype?: string; item?: string }) => ({
  id,
  item_id: o.item ?? `cred-${id}`,
  bank: o.bank ?? 'Banco A',
  subtype: o.subtype ?? 'CHECKING_ACCOUNT',
  name: id,
  number: '0000',
  taxNumber: o.titular,
})

const extrato = (id: string) => [
  { id: `pix-${id}`, date: '2026-09-02T12:00:00.000Z', amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'recebido' },
  { id: `antes-${id}`, date: '2026-08-31T12:00:00.000Z', amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'saiu' },
  { id: `depois-${id}`, date: '2026-09-02T12:00:00.000Z', amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'saiu' },
]

const contasDe = (g: Grupo) => [
  conta('c-cnpj', { titular: g.cnpj }),
  conta('c-cnpj-poupanca', { titular: g.cnpj, subtype: 'SAVINGS_ACCOUNT' }),
  conta('c-cnpj-outro-banco', { titular: g.cnpj, bank: 'Banco C' }),
  conta('c-outro-id', { titular: g.outro, bank: 'Banco B' }),
  conta('c-outro-solta', { titular: g.outro, bank: 'Banco B' }),
  conta('c-cred-corrente', { titular: g.outro, bank: 'Banco X', item: 'cred-x' }),
  conta('c-cred-poupanca', { titular: g.outro, bank: 'Banco X', item: 'cred-x', subtype: 'SAVINGS_ACCOUNT' }),
  conta('c-sem-titular', { titular: undefined }),
]

// Conta cujo extrato o mcp.ai respondeu vazio e suspeito na página 1: o sync a pula.
function instalar(contas: ReturnType<typeof conta>[], puladas: string[] = []) {
  const cenario: CenarioMcpai = { contas: { BANK: contas }, extratos: Object.fromEntries(contas.map(c => [c.id, extrato(c.id)])) }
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
// Cada URL que o sync abriu no mcp.ai: a da credencial do grupo pedido, e só ela.
const urlsAbertas = () => [...new Set((falso?.chamadas ?? []).map(c => c.url))]
const zerarChamadas = () => { if (falso) falso.chamadas.length = 0 }

async function pix(g: Grupo, cnpj = g.cnpj) {
  const r = await mcpai.buscarPixRecebidos(PERIODO.inicio, PERIODO.fim, { id: g.id, cnpj })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return r.ok ? { ids: r.transacoes.map(t => t.transacaoId).sort(), puladas: r.contasPuladas } : { ids: [], puladas: [] }
}

async function despesas(g: Grupo, liberadas: { banco: string; contaId: string | null; inicioEm: Date | null }[], cnpj = g.cnpj) {
  const r = await mcpai.buscarSaidasOpenFinance(PERIODO.inicio, PERIODO.fim, { id: g.id, cnpj }, liberadas)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  return r.ok ? { ids: r.transacoes.map(t => t.transacaoId).sort(), puladas: r.contasPuladas } : { ids: [], puladas: [] }
}

const pixDe = (...contas: string[]) => contas.map(c => `pix-${c}`).sort()

// ─── PIX ─────────────────────────────────────────────────────────────────────

test('PIX: com chave própria entram as contas do CNPJ do grupo, a liberada por id e a corrente da credencial liberada', async () => {
  const g = await grupo({ ids: ['c-outro-id', 'cred-x'] })
  instalar(contasDe(g))
  assert.deepEqual((await pix(g)).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco', 'c-outro-id', 'c-cred-corrente'))
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco', 'c-cred-corrente', 'c-outro-id'])
})

test('PIX: sem chave própria os ids gravados não valem e entram só as contas do CNPJ do grupo', async () => {
  const g = await grupo({ chave: null, ids: ['c-outro-id', 'cred-x'] })
  instalar(contasDe(g))
  assert.deepEqual((await pix(g)).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco'))
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('PIX: grupo sem CNPJ único (vazio) traz só as contas liberadas por id', async () => {
  const g = await grupo({ ids: ['c-outro-id', 'cred-x'] })
  instalar(contasDe(g))
  assert.deepEqual((await pix(g, '')).ids, pixDe('c-outro-id', 'c-cred-corrente'))
  assert.deepEqual(lidas(), ['c-cred-corrente', 'c-outro-id'])
})

test('PIX: o CNPJ do grupo com pontuação casa com o titular só em dígitos', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await pix(g, formatarCpfCnpj(g.cnpj))).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco'))
})

test('PIX: id da conta liberado numa poupança do CNPJ do grupo ou da credencial não a traz', async () => {
  const g = await grupo({ ids: ['c-cnpj-poupanca', 'c-cred-poupanca'] })
  instalar(contasDe(g))
  assert.deepEqual((await pix(g)).ids, pixDe('c-cnpj', 'c-cnpj-outro-banco'))
})

test('PIX: a conta do CNPJ cujo banco está na lista fixa é lida, mas o PIX dela fica de fora', async () => {
  const g = await grupo()
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA }), conta('c-fora-da-lista', { bank: 'Banco C', titular: CNPJ_DA_LISTA })])
  assert.deepEqual((await pix(g, CNPJ_DA_LISTA)).ids, pixDe('c-fora-da-lista'))
  assert.deepEqual(lidas(), ['c-fora-da-lista', 'c-na-lista'])
})

test('PIX: conta pulada do banco da lista fixa não aparece entre as puladas; a de outro banco aparece', async () => {
  const g = await grupo()
  instalar(
    [conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA }), conta('c-fora-da-lista', { bank: 'Banco C', titular: CNPJ_DA_LISTA })],
    ['c-na-lista', 'c-fora-da-lista'],
  )
  assert.deepEqual((await pix(g, CNPJ_DA_LISTA)).puladas, ['Banco C'])
})

test('PIX: sem a lista fixa para o CNPJ do grupo, o banco que está nela em outro grupo entra', async () => {
  const g = await grupo()
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: g.cnpj })])
  assert.deepEqual((await pix(g)).ids, pixDe('c-na-lista'))
})

// ─── Despesas ────────────────────────────────────────────────────────────────

const PORBANCO_A = { banco: 'Banco A', contaId: null, inicioEm: null }

test('Despesas: linha por banco sem início traz as saídas das contas do CNPJ daquele banco, inteiras', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  const r = await despesas(g, [PORBANCO_A])
  assert.deepEqual(r.ids, ['antes-c-cnpj', 'depois-c-cnpj'])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('Despesas: linha por banco com início traz só as saídas a partir do início', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await despesas(g, [{ ...PORBANCO_A, inicioEm: INICIO }])).ids, ['depois-c-cnpj'])
})

test('Despesas: linha por conta de outro CNPJ, com chave própria, traz a conta pelo início da linha', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  const r = await despesas(g, [{ banco: 'Banco B', contaId: 'c-outro-id', inicioEm: INICIO }])
  assert.deepEqual(r.ids, ['depois-c-outro-id'])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco', 'c-outro-id'])
})

test('Despesas: sem chave própria a conta de outro CNPJ liberada por id nem é lida', async () => {
  const g = await grupo({ chave: null })
  instalar(contasDe(g))
  const r = await despesas(g, [{ banco: 'Banco B', contaId: 'c-outro-id', inicioEm: null }])
  assert.deepEqual(r.ids, [])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('Despesas: a linha por banco não traz a conta de outro CNPJ do mesmo banco', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await despesas(g, [{ banco: 'Banco B', contaId: null, inicioEm: null }])).ids, [])
})

test('Despesas: linha por conta com o id da credencial não traz a corrente dela; a via da credencial é só do PIX', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await despesas(g, [{ banco: 'Banco X', contaId: 'cred-x', inicioEm: null }])).ids, [])
  assert.deepEqual(lidas(), ['c-cnpj', 'c-cnpj-outro-banco'])
})

test('Despesas: a lista fixa do PIX não vale; a conta do banco da lista entra pela linha por banco', async () => {
  const g = await grupo()
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA })])
  assert.deepEqual((await despesas(g, [{ banco: BANCO_DA_LISTA, contaId: null, inicioEm: null }], CNPJ_DA_LISTA)).ids, ['antes-c-na-lista', 'depois-c-na-lista'])
})

test('Despesas: grupo sem CNPJ único (vazio) não traz conta pela linha por banco, só pela linha por conta', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  const r = await despesas(g, [PORBANCO_A, { banco: 'Banco B', contaId: 'c-outro-id', inicioEm: null }], '')
  assert.deepEqual(r.ids, ['antes-c-outro-id', 'depois-c-outro-id'])
  assert.deepEqual(lidas(), ['c-outro-id'])
})

const porConta = (inicioEm: Date | null) => ({ banco: 'Banco A', contaId: 'c-cnpj', inicioEm })

test('Despesas: conta do CNPJ com linha por banco e por conta vale o menor início', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await despesas(g, [{ ...PORBANCO_A, inicioEm: INICIO_TARDE }, porConta(INICIO)])).ids, ['depois-c-cnpj'])
})

test('Despesas: conta do CNPJ com uma linha sem início e outra com início vale desde o começo', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await despesas(g, [{ ...PORBANCO_A, inicioEm: INICIO_TARDE }, porConta(null)])).ids, ['antes-c-cnpj', 'depois-c-cnpj'])
})

test('Despesas: conta do CNPJ só com a linha por banco de início tardio não tem saída dentro do período', async () => {
  const g = await grupo()
  instalar(contasDe(g))
  assert.deepEqual((await despesas(g, [{ ...PORBANCO_A, inicioEm: INICIO_TARDE }])).ids, [])
})

test('Despesas: conta pulada fica entre as puladas com o banco dela, mesmo o da lista fixa do PIX', async () => {
  const g = await grupo()
  instalar([conta('c-na-lista', { bank: BANCO_DA_LISTA, titular: CNPJ_DA_LISTA })], ['c-na-lista'])
  assert.deepEqual((await despesas(g, [{ banco: BANCO_DA_LISTA, contaId: null, inicioEm: null }], CNPJ_DA_LISTA)).puladas, [BANCO_DA_LISTA])
})

// ─── Dois grupos ─────────────────────────────────────────────────────────────

// A credencial é a do grupo pedido, pelo id: a chave e os ids liberados de um grupo não servem a outro. O mesmo fetch falso
// responde a qualquer URL; o que distingue os grupos é a URL aberta e as contas lidas. A ordem A, B, A pega a credencial de um
// grupo reaproveitada no seguinte, em qualquer direção.
test('PIX: cada grupo lê o mcp.ai com a chave e os ids liberados dele, não com os do outro', async () => {
  const a = await grupo({ ids: ['a-liberada'] })
  const b = await grupo({ ids: ['b-liberada'] })
  instalar([
    conta('a-propria', { titular: a.cnpj }), conta('a-liberada', { titular: a.outro }),
    conta('b-propria', { titular: b.cnpj }), conta('b-liberada', { titular: b.outro }),
  ])
  for (const g of [a, b, a]) {
    zerarChamadas()
    const prefixo = g === a ? 'a' : 'b'
    assert.deepEqual((await pix(g)).ids, pixDe(`${prefixo}-propria`, `${prefixo}-liberada`))
    assert.deepEqual(lidas(), [`${prefixo}-liberada`, `${prefixo}-propria`])
    assert.deepEqual(urlsAbertas(), [g.url])
  }
})

test('Despesas: o grupo com chave própria lê a conta liberada; o de chave global, pedido depois, não a lê nem usa a chave do outro', async () => {
  const comChave = await grupo()
  const semChave = await grupo({ chave: null })
  instalar([
    conta('a-propria', { titular: comChave.cnpj }), conta('a-liberada', { titular: comChave.outro }),
    conta('b-propria', { titular: semChave.cnpj }), conta('b-liberada', { titular: semChave.outro }),
  ])
  const linhas = (prefixo: string) => [{ banco: 'Banco A', contaId: null, inicioEm: null }, { banco: 'Banco A', contaId: `${prefixo}-liberada`, inicioEm: null }]
  for (const [g, prefixo] of [[comChave, 'a'], [semChave, 'b'], [comChave, 'a']] as const) {
    zerarChamadas()
    const esperadas = g === comChave ? [`${prefixo}-liberada`, `${prefixo}-propria`] : [`${prefixo}-propria`]
    assert.deepEqual((await despesas(g, linhas(prefixo))).ids, esperadas.flatMap(c => [`antes-${c}`, `depois-${c}`]).sort())
    assert.deepEqual(lidas(), esperadas)
    assert.deepEqual(urlsAbertas(), [g.url])
  }
})
