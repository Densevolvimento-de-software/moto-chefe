// Teste de banco: a rota que sincroniza as Despesas (Importar do Banco) do grupo ativo (#634, PR6a). Fronteira simulada: a sessão, o cookie do grupo ativo e o mcp.ai (fetch).
// Login, papel, grupo ativo, chave, conversão, respostas por conta, marcas e gravação rodam no Postgres descartável. O grupo do sync é o da sessão, e o modo completo
// (o histórico inteiro, que é o mais pesado) só vale para quem categoriza.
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
const PREFIXO = 'DSROTA'
const CHAVE = 'open_finance_por_conta'
const DIA = 86_400_000
const haDias = (n: number) => new Date(Date.now() - n * DIA)

let sessao: Record<string, unknown> | null = null
let cookieGrupo: string | undefined

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let cifrar: typeof import('@/lib/cripto')['cifrar']
let POST: typeof import('./route')['POST']
let soltarTrava: () => Promise<void>
let desfazerMocks: (() => void)[] = []
before(async () => {
  // O papel que decide o modo completo é o de verdade (`podeCategorizarDespesaBanco`); só a sessão é simulada.
  const auth = await import('@/lib/auth')
  desfazerMocks = [
    mock.module('@/lib/auth', { namedExports: { ...auth, getUsuarioLogado: async () => { if (!sessao) throw new Error('sem sessão'); return sessao } } }),
    mock.module('next/headers', { namedExports: {
      cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
      headers: async () => new Headers(),
    } }),
  ].map(m => () => m.restore())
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
  for (const desfazer of desfazerMocks) desfazer()
  if (contaIds.length > 0) {
    const grupos = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
    for (const tabela of ['despesas_open_finance', 'despesas_of_sync_status', 'log_acoes']) await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in ${grupos}`)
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
  await db.insert(schema.openFinanceConversoes).values({ grupoId: base.grupoId, conferencia: {} })
  return { ...base, cnpj, url }
}
/** Quem escolheu este grupo no seletor, com o papel pedido. */
async function logarNoGrupo(g: Rede, papel: 'admin_geral' | 'admin_socio') {
  const id = await semearUsuario(db, g, { papel, semLoja: true })
  // O admin_geral enxerga qualquer grupo; o sócio, só os da Conta dele em `grupos_acesso`.
  sessao = { ...sessaoDe(g, papel, id, { gruposAcesso: [g.grupoId] }), lojaId: null, contaId: papel === 'admin_geral' ? null : g.contaId, categorizaDespesaBanco: false }
  cookieGrupo = g.grupoId
}

const conta = (id: string) => ({ id, item_id: `cx-${id}`, subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '987654321-0' })
const saida = (id: string, dias: number) => ({ id: `${id}-d${dias}`, date: haDias(dias).toISOString(), amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: `saida ${dias}` })
const instalar = (id: string, ...dias: number[]) => { falso = instalarMcpaiFalso({ contas: { BANK: [conta(id)] }, extratos: { [id]: dias.map(d => saida(id, d)) } }) }
async function chamar(corpo: unknown = { modo: 'forcado' }) {
  const r = await POST(new NextRequest('http://localhost/api/despesas/sincronizar', { method: 'POST', body: JSON.stringify(corpo) }))
  return { status: r.status, corpo: await r.json() }
}
async function respondida(g: Pick<Rede, 'grupoId' | 'contaId'>, contaMcpai: string, despesa: boolean, lidaEm: Date | null = null) {
  await db.insert(schema.openFinanceContas).values({
    contaId: g.contaId, grupoId: g.grupoId, contaMcpai, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: new Date('2026-12-01T12:00:00Z'),
    respondidoEm: new Date('2026-12-02T12:00:00Z'), despesa, despesaLidaEm: lidaEm,
  })
}
const gravados = async (g: Pick<Rede, 'grupoId'>) => (await execRows(sql`select transacao_id from despesas_open_finance where grupo_id = ${g.grupoId} order by transacao_id`)).map(l => l.transacao_id as string)
const chamadasAoMcp = () => falso?.chamadas.length ?? 0

test('sem sessão a rota responde 401, e papel sem a tela de Despesas responde 403 sem abrir o mcp.ai', async () => {
  const g = await rede('g')
  instalar('x', 1)
  assert.deepEqual(await chamar(), { status: 401, corpo: { error: 'Sessão expirada' } })

  const id = await semearUsuario(db, g, { papel: 'vendedor' })
  sessao = sessaoDe(g, 'vendedor', id)
  assert.deepEqual(await chamar(), { status: 403, corpo: { error: 'Sem permissão' } })
  assert.equal(chamadasAoMcp(), 0)
})

test('grupo convertido e liberado: a rota grava as saídas das contas com "Sim" e responde só as contas puladas, sem id nem URL', async () => {
  const g = await rede('g')
  const [recebe, reserva] = [`recebe-${randomUUID()}`, `reserva-${randomUUID()}`]
  await respondida(g, recebe, true)
  await respondida(g, reserva, false)
  await logarNoGrupo(g, 'admin_geral')
  falso = instalarMcpaiFalso({ contas: { BANK: [conta(recebe), conta(reserva)] }, extratos: { [recebe]: [saida(recebe, 1)], [reserva]: [saida(reserva, 1)] } })

  const r = await chamar()
  assert.deepEqual(r, { status: 200, corpo: { ok: true, contasPuladas: [] } })
  assert.deepEqual(await gravados(g), [`${recebe}-d1`])
})

test('o grupo do sync é o da sessão: um grupo forjado no corpo do pedido não é lido nem recebe saída', async () => {
  const doOutro = await rede('outro')
  const alheia = `alheia-${randomUUID()}`
  await respondida(doOutro, alheia, true)
  const g = await rede('g')
  await logarNoGrupo(g, 'admin_geral')
  instalar(alheia, 1)

  const r = await chamar({ modo: 'forcado', grupoId: doOutro.grupoId, contaId: doOutro.contaId })
  assert.equal(r.status, 200)
  assert.deepEqual(await gravados(doOutro), [])
  assert.deepEqual(await gravados(g), [], 'o grupo da sessão não tem essa conta')
  assert.ok(falso!.chamadas.every(c => c.url === g.url), 'só a URL do grupo da sessão foi aberta')
})

test('o modo completo só vale para quem categoriza: o sócio sem a marca cai no normal (cache de 10 minutos), e o Admin Geral relê o histórico', async () => {
  const g = await rede('g')
  const x = `x-${randomUUID()}`
  await respondida(g, x, true, haDias(5))
  // O grupo acabou de sincronizar: o modo normal não abre o mcp.ai.
  await db.insert(schema.despesasOfSyncStatus).values({ grupoId: g.grupoId, ultimaSincronizacao: new Date(Date.now() - 60_000) })
  instalar(x, 60, 1)

  await logarNoGrupo(g, 'admin_socio')
  assert.deepEqual(await chamar({ modo: 'completo' }), { status: 200, corpo: { ok: true, contasPuladas: [] } })
  assert.equal(chamadasAoMcp(), 0)
  assert.deepEqual(await gravados(g), [])

  await logarNoGrupo(g, 'admin_geral')
  assert.deepEqual(await chamar({ modo: 'completo' }), { status: 200, corpo: { ok: true, contasPuladas: [] } })
  assert.deepEqual(await gravados(g), [`${x}-d1`, `${x}-d60`].sort(), 'completo ignora a marca da conta (5 dias) e o cache do grupo')
})
