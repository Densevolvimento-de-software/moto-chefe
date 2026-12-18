// Teste de banco: a rota que sincroniza o PIX do grupo ativo (#634, PR5a). Fronteira simulada: a sessão, o cookie do grupo ativo e o mcp.ai (fetch).
// Login, papel, grupo ativo, chave, conversão, respostas por conta e gravação rodam no Postgres descartável. O grupo do sync é o da sessão: um
// grupo no corpo do pedido não vale.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { instalarMcpaiFalso } from '@/test/mcpai-falso'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const PREFIXO = 'PXROTA'
const CHAVE = 'open_finance_por_conta'

let sessao: Record<string, unknown> | null = null
let cookieGrupo: string | undefined
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (!sessao) throw new Error('sem sessão'); return sessao } } }),
  mock.module('next/headers', { namedExports: {
    cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
    headers: async () => new Headers(),
  } }),
]

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let cifrar: typeof import('@/lib/cripto')['cifrar']
let POST: typeof import('./route')['POST']
let soltarTrava: () => Promise<void>
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ POST } = await import('./route'))
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
beforeEach(async () => {
  sessao = null
  cookieGrupo = undefined
  mock.method(console, 'log', () => {})
  mock.method(console, 'error', () => {})
  await ligarLiberacao(db, CHAVE, 'todos')
})
afterEach(async () => {
  falso?.restaurar()
  falso = undefined
  mock.restoreAll()
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  for (const m of mocks) m.restore()
  if (contaIds.length > 0) {
    const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
    for (const tabela of ['pix_recebimentos_mcp', 'pix_mcp_sync_status', 'log_acoes']) await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in ${grupos}`)
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Rede = Base & { cnpj: string; url: string }
async function rede(rotulo: string): Promise<Rede> {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj })
  contaIds.push(base.contaId)
  const url = `https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}`
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(url)} where id = ${base.grupoId}`)
  return { ...base, cnpj, url }
}
/** Admin Geral que escolheu este grupo no seletor. */
async function logarNoGrupo(g: Rede) {
  const id = await semearUsuario(db, g, { papel: 'admin_geral', semLoja: true })
  sessao = { ...sessaoDe(g, 'admin_geral', id), lojaId: null, contaId: null }
  cookieGrupo = g.grupoId
}

const conta = (id: string, titular?: string) => ({ id, item_id: `cx-${id}`, subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '987654321-0', taxNumber: titular })
const credito = (id: string) => ({ id: `${id}-pix`, date: new Date(Date.now() - 86_400_000).toISOString(), amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'recebido' })
const instalar = (...ids: { id: string; titular?: string }[]) => {
  falso = instalarMcpaiFalso({ contas: { BANK: ids.map(c => conta(c.id, c.titular)) }, extratos: Object.fromEntries(ids.map(c => [c.id, [credito(c.id)]])) })
}
async function chamar(corpo: unknown = { forcar: true }) {
  const r = await POST(new NextRequest('http://localhost/api/pix-mcp/sincronizar', { method: 'POST', body: JSON.stringify(corpo) }))
  return { status: r.status, corpo: await r.json() }
}
async function respondida(g: Pick<Rede, 'grupoId' | 'contaId'>, contaMcpai: string, pix: boolean) {
  await db.insert(schema.openFinanceContas).values({
    contaId: g.contaId, grupoId: g.grupoId, contaMcpai, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: new Date('2026-12-01T12:00:00Z'),
    respondidoEm: new Date('2026-12-02T12:00:00Z'), pix,
  })
}
const gravados = async (g: Pick<Rede, 'grupoId'>) => (await execRows(sql`select transacao_id from pix_recebimentos_mcp where grupo_id = ${g.grupoId} order by transacao_id`)).map(l => l.transacao_id as string)
const chamadasAoMcp = () => falso?.chamadas.length ?? 0

test('sem sessão a rota responde 401, e papel sem a tela PIX responde 403 sem abrir o mcp.ai', async () => {
  const g = await rede('g')
  instalar({ id: 'x' })
  assert.deepEqual(await chamar(), { status: 401, corpo: { error: 'Sessão expirada' } })

  const id = await semearUsuario(db, g, { papel: 'mecanico' })
  sessao = sessaoDe(g, 'mecanico', id)
  assert.deepEqual(await chamar(), { status: 403, corpo: { error: 'Sem permissão' } })
  assert.equal(chamadasAoMcp(), 0)
})

test('grupo convertido e liberado: a rota grava o PIX das contas com "Sim" e responde só as contas puladas, sem id nem URL', async () => {
  const g = await rede('g')
  await db.insert(schema.openFinanceConversoes).values({ grupoId: g.grupoId, conferencia: {} })
  const [recebe, reserva] = [`recebe-${randomUUID()}`, `reserva-${randomUUID()}`]
  await respondida(g, recebe, true)
  await respondida(g, reserva, false)
  await logarNoGrupo(g)
  instalar({ id: recebe }, { id: reserva, titular: g.cnpj })

  const r = await chamar()
  assert.deepEqual(r, { status: 200, corpo: { ok: true, contasPuladas: [] } })
  assert.deepEqual(await gravados(g), [`${recebe}-pix`])
})

test('o grupo do sync é o da sessão: um grupo forjado no corpo do pedido não é lido nem recebe PIX', async () => {
  const doOutro = await rede('outro')
  await db.insert(schema.openFinanceConversoes).values({ grupoId: doOutro.grupoId, conferencia: {} })
  const alheia = `alheia-${randomUUID()}`
  await respondida(doOutro, alheia, true)
  const g = await rede('g')
  await logarNoGrupo(g)
  instalar({ id: alheia })

  const r = await chamar({ forcar: true, grupoId: doOutro.grupoId, contaId: doOutro.contaId })
  assert.equal(r.status, 200)
  assert.deepEqual(await gravados(doOutro), [])
  assert.deepEqual(await gravados(g), [], 'o grupo da sessão não tem essa conta (nem pelo CNPJ)')
  assert.ok(falso!.chamadas.every(c => c.url === g.url), 'só a URL do grupo da sessão foi aberta')
})
