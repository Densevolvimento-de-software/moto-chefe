// Bancos com conta de outro CNPJ (#577, ADR-0023): a conta cadastrada no grupo pelo item_id aparece no bloco à parte,
// só com a Liberação gradual `bancos_conta_outro_cnpj` ligada, e a conta que a conexão enxerga sem cadastro fica de fora.
// Só o `fetch` (o mcp.ai) é falso. Credencial, banco e Liberação são os de verdade. O teste chama saldosDaTelaBancos,
// a mesma função que a página usa.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

let cookieGrupo: string | undefined
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
} })

const PREFIXO = 'MCPOUTRO577'
const URL_A = 'https://mcp.invalido.test/conta-a'
const URL_B = 'https://mcp.invalido.test/conta-b'
const URL_GLOBAL = 'https://mcp.invalido.test/global'
const CHAVE = 'bancos_conta_outro_cnpj'

type Db = typeof import('@/lib/db')['db']
type Schema = typeof import('@/lib/db/schema')
type Cripto = typeof import('@/lib/cripto')
type BancosSaldos = typeof import('./bancos-saldos')
let db: Db
let schema: Schema
let cifrar: Cripto['cifrar']
let saldosDaTelaBancos: BancosSaldos['saldosDaTelaBancos']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ saldosDaTelaBancos } = await import('./bancos-saldos'))
  // A chave é compartilhada com os outros arquivos da liberação: esperar a vez, não apagar a linha deles.
  soltarTrava = await travarChaveDeTeste()
})

const fetchOriginal = globalThis.fetch
const envOriginal = process.env.MCPAI_ENDPOINT_URL
const contaIds: string[] = []
beforeEach(async () => {
  await desligarLiberacao(db, CHAVE)
  cookieGrupo = undefined
  conexoes.clear()
  pedidosDeSaldo.length = 0
})
after(async () => {
  globalThis.fetch = fetchOriginal
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  await desligarLiberacao(db, CHAVE)
  if (contaIds.length > 0) await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// CNPJ só de dígitos e único: a credencial acha o grupo pelos dígitos entre todos os grupos ativos do banco.
const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

type Conexao = { contas: unknown[]; saldos: unknown[] }
const conexoes = new Map<string, Conexao>()
const pedidosDeSaldo: string[] = []

const conta = (id: string, cnpj: string, itemId: string, subtype = 'CHECKING_ACCOUNT') => ({
  id, item_id: itemId, bank: 'Banco de teste', subtype, taxNumber: cnpj, number: '1', name: id,
})
const saldo = (id: string) => ({ account_id: id, balance: { balance: '1234.56' } })

// Resposta do mcp.ai no formato SSE que o cliente lê.
const sse = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

function mcpFalso(conexao: Conexao, init?: RequestInit): Response {
  const corpo = JSON.parse(String(init?.body ?? '{}')) as {
    id: number
    method: string
    params?: { name?: string; arguments?: { account_ids?: string[] } }
  }
  if (corpo.method === 'initialize') return sse({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
  const nome = corpo.params?.name
  const resposta = (payload: unknown) => sse({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
  if (nome === 'openfinance_list_accounts') return resposta({ results: conexao.contas })
  if (nome === 'openfinance_get_account_balance') {
    const ids = corpo.params?.arguments?.account_ids ?? []
    pedidosDeSaldo.push(...ids)
    return resposta({ results: conexao.saldos.filter(s => ids.includes((s as { account_id: string }).account_id)) })
  }
  if (nome === 'openfinance_force_sync') return resposta({ ok: true })
  throw new Error(`chamada inesperada ao mcp.ai falso: ${nome ?? corpo.method}`)
}

globalThis.fetch = (async (alvo: string | URL | Request, init?: RequestInit) => {
  const conexao = conexoes.get(String(alvo))
  if (!conexao) throw new Error(`fetch inesperado: ${String(alvo)}`)
  return mcpFalso(conexao, init)
}) as typeof fetch

type Grupo = { cnpj: string; grupoId: string; usuario: ReturnType<typeof sessaoDe> & { email: string } }

// Conta real no banco. `chave` nula = sem chave própria; `pixIds` = os item_id cadastrados no grupo.
async function semearGrupo(chave: string | null, pixIds: string[] = [], cnpj = cnpjNovo()): Promise<Grupo> {
  const base: Base = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj })
  contaIds.push(base.contaId)
  if (chave) await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(chave)} where id = ${base.grupoId}`)
  await db.update(schema.grupos).set({ mcpaiContasPixIds: pixIds }).where(eq(schema.grupos.id, base.grupoId))
  return { cnpj, grupoId: base.grupoId, usuario: { ...sessaoDe(base, 'aux_adm', randomUUID()), email: `${randomUUID()}@teste.invalid` } }
}

// Como a página Bancos, com o grupo ativo da sessão no cookie.
async function lerBancos(g: Grupo) {
  cookieGrupo = g.grupoId
  return saldosDaTelaBancos(g.usuario, { id: g.grupoId, cnpj: g.cnpj }, () => {})
}

const ids = (contas: { id: string }[]) => contas.map(c => c.id)

test('conta do CNPJ do grupo entra só no bloco normal, mesmo com a liberação ligada', async () => {
  const g = await semearGrupo(URL_A, ['item-outro'])
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  conexoes.set(URL_A, { contas: [conta('c-grupo', g.cnpj, 'item-grupo')], saldos: [saldo('c-grupo')] })

  const r = await lerBancos(g)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(ids(r.contas), ['c-grupo'])
  assert.deepEqual(r.contasDeOutroCnpj, [])
})

test('conta de outro CNPJ cadastrada pelo item_id (liberação ligada) vai ao bloco à parte, com saldo e CNPJ; fora de contas (o total)', async () => {
  const g = await semearGrupo(URL_A, ['item-outro'])
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  const cnpjOutro = cnpjNovo()
  conexoes.set(URL_A, {
    contas: [
      conta('c-grupo', g.cnpj, 'item-grupo'),
      conta('c-outra', cnpjOutro, 'item-outro'),
      conta('c-poupanca', cnpjOutro, 'item-outro', 'SAVINGS_ACCOUNT'),
    ],
    saldos: [saldo('c-grupo'), saldo('c-outra'), saldo('c-poupanca')],
  })

  const r = await lerBancos(g)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(ids(r.contas), ['c-grupo'])
  assert.deepEqual(r.contasDeOutroCnpj.map(c => ({ id: c.id, cnpj: c.cnpj, numero: c.numero, saldo: c.saldo })), [
    { id: 'c-outra', cnpj: cnpjOutro, numero: '1', saldo: { valor: '1234.56', tempoReal: true, atualizadoEm: null } },
  ])
  // Poupança fica de fora mesmo cadastrada: o bloco é de conta corrente.
  assert.equal(pedidosDeSaldo.includes('c-poupanca'), false)
})

test('conta de outro CNPJ que a conexão enxerga e não está cadastrada fica fora de tudo, e o saldo dela não é pedido', async () => {
  const g = await semearGrupo(URL_A, ['item-outro'])
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  const cnpjOutro = cnpjNovo()
  conexoes.set(URL_A, {
    contas: [conta('c-grupo', g.cnpj, 'item-grupo'), conta('c-nao-cadastrada', cnpjOutro, 'item-sem-cadastro')],
    saldos: [saldo('c-grupo'), saldo('c-nao-cadastrada')],
  })

  const r = await lerBancos(g)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(ids(r.contas), ['c-grupo'])
  assert.deepEqual(r.contasDeOutroCnpj, [])
  assert.equal(pedidosDeSaldo.includes('c-nao-cadastrada'), false)
})

test('liberação desligada: a conta cadastrada de outro CNPJ não aparece e o saldo dela não é pedido; o bloco normal segue igual', async () => {
  const g = await semearGrupo(URL_A, ['item-outro'])
  const cnpjOutro = cnpjNovo()
  conexoes.set(URL_A, {
    contas: [conta('c-grupo', g.cnpj, 'item-grupo'), conta('c-outra', cnpjOutro, 'item-outro')],
    saldos: [saldo('c-grupo'), saldo('c-outra')],
  })

  const r = await lerBancos(g)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(ids(r.contas), ['c-grupo'])
  assert.deepEqual(r.contasDeOutroCnpj, [])
  assert.equal(pedidosDeSaldo.includes('c-outra'), false)
})

test('sem chave própria do mcp.ai, a conta cadastrada de outro CNPJ não entra (vale a chave global, de outra empresa)', async () => {
  const g = await semearGrupo(null, ['item-outro'])
  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  process.env.MCPAI_ENDPOINT_URL = URL_GLOBAL
  const cnpjOutro = cnpjNovo()
  conexoes.set(URL_GLOBAL, { contas: [conta('c-outra', cnpjOutro, 'item-outro')], saldos: [saldo('c-outra')] })

  const r = await lerBancos(g)
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  if (!r.ok) return
  assert.deepEqual(r.contasDeOutroCnpj, [])
  assert.equal(pedidosDeSaldo.includes('c-outra'), false)
})

test('dois grupos com a liberação ligada: cada um vê só as contas da própria conexão', async () => {
  // B cadastra também o item de A, mas a conexão de B não enxerga esse item: cada grupo lê só a própria conexão.
  const a = await semearGrupo(URL_A, ['item-x'])
  const b = await semearGrupo(URL_B, ['item-y', 'item-x'])
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.grupoId, b.grupoId])
  conexoes.set(URL_A, {
    contas: [conta('c-a', a.cnpj, 'item-a'), conta('c-x', cnpjNovo(), 'item-x')],
    saldos: [saldo('c-a'), saldo('c-x')],
  })
  conexoes.set(URL_B, {
    contas: [conta('c-b', b.cnpj, 'item-b'), conta('c-y', cnpjNovo(), 'item-y')],
    saldos: [saldo('c-b'), saldo('c-y')],
  })

  const rA = await lerBancos(a)
  const rB = await lerBancos(b)
  assert.equal(rA.ok, true, rA.ok ? '' : rA.erro)
  assert.equal(rB.ok, true, rB.ok ? '' : rB.erro)
  if (!rA.ok || !rB.ok) return
  assert.deepEqual(ids(rA.contas), ['c-a'])
  assert.deepEqual(ids(rA.contasDeOutroCnpj), ['c-x'])
  assert.deepEqual(ids(rB.contas), ['c-b'])
  assert.deepEqual(ids(rB.contasDeOutroCnpj), ['c-y'])
})

test('dois grupos de Contas diferentes com o mesmo CNPJ: cada um usa a própria chave e as próprias contas cadastradas', async () => {
  // O CNPJ não é único em `grupos`. Pelo CNPJ, B leria a chave e os item_id de A e mostraria as contas de A.
  const a = await semearGrupo(URL_A, ['item-x'])
  const b = await semearGrupo(URL_B, [], a.cnpj)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.grupoId, b.grupoId])
  conexoes.set(URL_A, {
    contas: [conta('c-a', a.cnpj, 'item-a'), conta('c-x', cnpjNovo(), 'item-x')],
    saldos: [saldo('c-a'), saldo('c-x')],
  })
  conexoes.set(URL_B, { contas: [conta('c-b', b.cnpj, 'item-b')], saldos: [saldo('c-b')] })

  const rB = await lerBancos(b)
  const rA = await lerBancos(a)
  assert.equal(rB.ok, true, rB.ok ? '' : rB.erro)
  assert.equal(rA.ok, true, rA.ok ? '' : rA.erro)
  if (!rA.ok || !rB.ok) return
  assert.deepEqual(ids(rB.contas), ['c-b'])
  assert.deepEqual(ids(rB.contasDeOutroCnpj), [])
  assert.deepEqual(ids(rA.contas), ['c-a'])
  assert.deepEqual(ids(rA.contasDeOutroCnpj), ['c-x'])
})

for (const aAtivo of [true, false]) test(`grupo sem chave própria com o CNPJ de um grupo ${aAtivo ? 'ativo' : 'desativado'} de outra Conta: recusa, sem ler a conexão global`, async () => {
  // A conexão global separa as contas pelo CNPJ. Com o CNPJ repetido entre Contas, B veria as contas de A por ela.
  const a = await semearGrupo(URL_A)
  if (!aAtivo) await db.update(schema.grupos).set({ ativo: false }).where(eq(schema.grupos.id, a.grupoId))
  const b = await semearGrupo(null, [], a.cnpj)
  process.env.MCPAI_ENDPOINT_URL = URL_GLOBAL
  conexoes.set(URL_GLOBAL, { contas: [conta('c-a-global', a.cnpj, 'item-a')], saldos: [saldo('c-a-global')] })

  const r = await lerBancos(b)
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.match(r.erro, /não tem chave própria do mcp\.ai/)
  assert.equal(pedidosDeSaldo.includes('c-a-global'), false)
})
