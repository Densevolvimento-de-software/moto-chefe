// Teste de banco: POST /api/webhooks/mercadopago chamado com um Request assinado como o Mercado Pago assina (HMAC do
// manifesto, conferido de verdade pela rota), no banco do test:db. A baixa do pagamento criado no prazo (#1096), o que é
// recusado, o reenvio, o alcance do pagamento (só a cobrança da external_reference) e a recusa por valor como o Admin >
// Mensalidades a lê. Fronteira mockada: a rede, a sessão e o next/cache.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomInt, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { apagarContasSemeadas, cnpjDeTeste, nomeDeTeste, semearContaBase, semearLoja } from '@/test/semear-conta'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida: este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'WH1096'
const SECRET = 'segredo-de-teste'
process.env.MP_WEBHOOK_SECRET = SECRET
process.env.MP_ACCESS_TOKEN = 'token-de-teste'
process.env.VERCEL_ENV = 'preview' // fora da produção: a rota só aceita live_mode falso

const pagamentosNoMercadoPago = new Map<string, Record<string, unknown>>()
const rede = mock.method(globalThis, 'fetch', async (endereco: string) => {
  const pg = pagamentosNoMercadoPago.get(endereco.split('/v1/payments/')[1] ?? '')
  return pg ? Response.json(pg) : new Response(null, { status: 404 })
})

let usuarioDaSessao = { papel: 'admin_geral' }
const fronteiras = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let POST: typeof import('./route')['POST']
let listarMensalidadesAction: typeof import('@/app/(dashboard)/admin/mensalidades/actions')['listarMensalidadesAction']
const contaIds: string[] = []
const notificacoes: string[] = []

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ POST } = await import('./route'))
  ;({ listarMensalidadesAction } = await import('@/app/(dashboard)/admin/mensalidades/actions'))
})

beforeEach(() => { rede.mock.resetCalls(); usuarioDaSessao = { papel: 'admin_geral' } })

after(async () => {
  rede.mock.restore()
  for (const f of fronteiras) f.restore()
  await db.execute(sql`delete from mensalidade_webhook_eventos where mp_notification_id = any(${sql.param(notificacoes)}::text[])`)
  await db.execute(sql`delete from mensalidades where grupo_id in (select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
  await apagarContasSemeadas(db, { contaIds, prefixo: P })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

/**
 * R$ 399 vencidos na sexta 25/12/2026 (prazo sem multa: segunda 28/12), com o link já refeito em 30/12: o gravado é
 * 399,00 + 8,25 = 407,25.
 */
const abrir = async (grupoId: string, lojaId: string) => (await linhas(sql`
  insert into mensalidades (grupo_id, loja_id, competencia, valor, acrescimo, vencimento)
  values (${grupoId}, ${lojaId}, '2026-12', 399, 8.25, '2026-12-25') returning id`))[0].id as string

/** Conta, grupo e loja próprios, com a cobrança de `abrir`. */
async function cobranca(nome: string) {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  contaIds.push(g.contaId)
  return { ...g, mensalidadeId: await abrir(g.grupoId, g.lojaId) }
}

/** Pagamento aprovado de R$ 399 criado em 24/12, no formato da consulta do Mercado Pago. Devolve o id. */
function pagamento(mensalidadeId: string, o: Record<string, unknown> = {}): string {
  const id = randomInt(10 ** 9, 2 * 10 ** 9)
  pagamentosNoMercadoPago.set(String(id), {
    id, status: 'approved', external_reference: mensalidadeId, transaction_amount: 399, live_mode: false,
    date_created: '2026-12-24T10:00:00.000-04:00', ...o,
  })
  return String(id)
}

async function avisar(pagamentoId: string, { notificacaoId = randomUUID() as string, secret = SECRET, liveMode = false } = {}) {
  notificacoes.push(notificacaoId)
  const requestId = `req-${notificacaoId}`
  const v1 = createHmac('sha256', secret).update(`id:${pagamentoId};request-id:${requestId};ts:1798000000;`).digest('hex')
  const resposta = await POST(new NextRequest(`http://localhost/api/webhooks/mercadopago?data.id=${pagamentoId}&type=payment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-signature': `ts=1798000000,v1=${v1}`, 'x-request-id': requestId },
    body: JSON.stringify({ id: notificacaoId, type: 'payment', action: 'payment.updated', live_mode: liveMode, data: { id: pagamentoId } }),
  }))
  return { status: resposta.status, corpo: await resposta.json() as Record<string, unknown> }
}

const ler = async (mensalidadeId: string) =>
  (await linhas(sql`select status, mp_payment_id, pago_em::text as pago_em from mensalidades where id = ${mensalidadeId}`))[0]
const ABERTA = { status: 'aberta', mp_payment_id: null, pago_em: null }
const eventos = (notificacaoId: string) => linhas(sql`
  select erro, processado_em is not null as processado from mensalidade_webhook_eventos where mp_notification_id = ${notificacaoId}`)

/** Cobranças em aberto do grupo como a tela do Admin as recebe, com a recusa de cada uma, pelo id. */
const noAdmin = async (grupoId: string) => Object.fromEntries((await listarMensalidadesAction())
  .filter(g => g.id === grupoId).flatMap(g => g.lojas).flatMap(l => l.abertas).map(a => [a.id, a.recusa]))

/** Avisa do pagamento e fixa quando a notificação chegou, que é o dia que o Admin mostra. */
async function avisarEm(recebidoEm: string, pagamentoId: string, o: { liveMode?: boolean } = {}) {
  const notificacaoId = randomUUID()
  const r = await avisar(pagamentoId, { ...o, notificacaoId })
  await db.execute(sql`update mensalidade_webhook_eventos set recebido_em = ${recebidoEm} where mp_notification_id = ${notificacaoId}`)
  return { ...r, notificacaoId }
}

const MOTIVO = 'valor pago R$ 399,00 menor que o devido R$ 407,25'
const FORA_DO_PRAZO = { date_created: '2026-12-30T10:00:00.000-04:00' }

test('pagamento criado no prazo e confirmado depois de o link ser refeito com encargos dá baixa', async () => {
  const c = await cobranca('NoPrazo')
  const pg = pagamento(c.mensalidadeId)
  const notificacaoId = randomUUID()
  assert.deepEqual(await avisar(pg, { notificacaoId }), { status: 200, corpo: { ok: true, acao: 'pagar' } })
  const depois = await ler(c.mensalidadeId)
  assert.deepEqual([depois.status, depois.mp_payment_id, depois.pago_em !== null], ['paga', pg, true])
  assert.deepEqual(await eventos(notificacaoId), [{ erro: null, processado: true }])
})

test('pagamento criado depois do prazo no valor sem encargos, com o link já refeito, é recusado e a cobrança segue aberta', async () => {
  const c = await cobranca('ForaDoPrazo')
  const notificacaoId = randomUUID()
  const pg = pagamento(c.mensalidadeId, FORA_DO_PRAZO)
  assert.deepEqual(await avisar(pg, { notificacaoId }), { status: 200, corpo: { ok: true, acao: 'erro' } })
  assert.deepEqual(await ler(c.mensalidadeId), { ...ABERTA, mp_payment_id: pg })
  assert.deepEqual(await eventos(notificacaoId), [{ erro: MOTIVO, processado: true }])
})

test('sem data de criação utilizável vale o gravado: valor menor é recusado, o gravado dá baixa', async () => {
  const c = await cobranca('SemData')
  for (const date_created of [undefined, null, '', 'ontem']) {
    const pg = pagamento(c.mensalidadeId, { date_created })
    assert.deepEqual((await avisar(pg)).corpo, { ok: true, acao: 'erro' }, String(date_created))
    assert.deepEqual(await ler(c.mensalidadeId), { ...ABERTA, mp_payment_id: pg }, String(date_created))
  }
  const r = await avisar(pagamento(c.mensalidadeId, { date_created: undefined, transaction_amount: 407.25 }))
  assert.deepEqual(r.corpo, { ok: true, acao: 'pagar' })
  assert.equal((await ler(c.mensalidadeId)).status, 'paga')
})

test('a mesma notificação de novo e outra notificação do mesmo pagamento não refazem a baixa', async () => {
  const c = await cobranca('Repetida')
  const pg = pagamento(c.mensalidadeId)
  const notificacaoId = randomUUID()
  assert.deepEqual((await avisar(pg, { notificacaoId })).corpo, { ok: true, acao: 'pagar' })
  const baixada = await ler(c.mensalidadeId)
  assert.deepEqual((await avisar(pg, { notificacaoId })).corpo, { ok: true, repetida: true })
  assert.deepEqual((await avisar(pg)).corpo, { ok: true, acao: 'ignorar' })
  assert.deepEqual(await ler(c.mensalidadeId), baixada)
})

test('pagamento pendente não grava nada na cobrança, não registra erro e não vira linha de recusa no Admin', async () => {
  const c = await cobranca('Pendente')
  const notificacaoId = randomUUID()
  const r = await avisar(pagamento(c.mensalidadeId, { status: 'pending' }), { notificacaoId })
  assert.deepEqual(r.corpo, { ok: true, acao: 'ignorar' })
  assert.deepEqual(await ler(c.mensalidadeId), ABERTA)
  assert.deepEqual(await eventos(notificacaoId), [{ erro: null, processado: true }])
  assert.deepEqual(await noAdmin(c.grupoId), { [c.mensalidadeId]: null })
})

test('assinatura de outro segredo: 401, sem consultar o Mercado Pago e sem gravar nada', async () => {
  const c = await cobranca('Assinatura')
  const notificacaoId = randomUUID()
  const r = await avisar(pagamento(c.mensalidadeId), { notificacaoId, secret: 'outro-segredo' })
  assert.equal(r.status, 401)
  assert.equal(rede.mock.callCount(), 0)
  assert.deepEqual(await eventos(notificacaoId), [])
  assert.deepEqual(await ler(c.mensalidadeId), ABERTA)
})

test('o pagamento da loja A baixa só a cobrança dela: a da loja B e a de outra Conta seguem abertas', async () => {
  const a = await cobranca('LojaA')
  const daLojaB = await abrir(a.grupoId, await semearLoja(db, a.grupoId, nomeDeTeste(P, 'LojaA', 'B')))
  const deOutraConta = await cobranca('OutraConta')
  assert.deepEqual((await avisar(pagamento(a.mensalidadeId))).corpo, { ok: true, acao: 'pagar' })
  assert.equal((await ler(a.mensalidadeId)).status, 'paga')
  assert.deepEqual(await ler(daLojaB), ABERTA)
  assert.deepEqual(await ler(deOutraConta.mensalidadeId), ABERTA)
})

// ─── A recusa no Admin > Mensalidades ────────────────────────────────────────

test('a recusa pelo valor aparece no Admin na cobrança, com quando o aviso chegou e os valores em reais', async () => {
  const c = await cobranca('RecusaNaTela')
  await avisarEm('2026-12-29T01:30:00.000Z', pagamento(c.mensalidadeId, FORA_DO_PRAZO))
  assert.deepEqual(await noAdmin(c.grupoId), { [c.mensalidadeId]: { em: new Date('2026-12-29T01:30:00.000Z'), motivo: MOTIVO } })
})

test('depois da recusa, um pagamento no valor devido dá baixa, grava o número dele e a cobrança sai da lista', async () => {
  const c = await cobranca('RecusaDepoisPaga')
  await avisar(pagamento(c.mensalidadeId, FORA_DO_PRAZO))
  assert.equal((await noAdmin(c.grupoId))[c.mensalidadeId]?.motivo, MOTIVO)
  const certo = pagamento(c.mensalidadeId, { ...FORA_DO_PRAZO, transaction_amount: 407.25 })
  assert.deepEqual((await avisar(certo)).corpo, { ok: true, acao: 'pagar' })
  assert.deepEqual([(await ler(c.mensalidadeId)).status, (await ler(c.mensalidadeId)).mp_payment_id], ['paga', certo])
  assert.deepEqual(await noAdmin(c.grupoId), {})
})

test('outro aviso do mesmo pagamento que não é recusa por valor não troca o motivo nem o dia; nova recusa mostra a mais recente', async () => {
  const c = await cobranca('OutrosErros')
  const pg = pagamento(c.mensalidadeId, FORA_DO_PRAZO)
  const recusado = pagamentosNoMercadoPago.get(pg)!
  await avisarEm('2026-12-28T15:00:00.000Z', pg)
  const primeira = { [c.mensalidadeId]: { em: new Date('2026-12-28T15:00:00.000Z'), motivo: MOTIVO } }

  // Cada um grava um `erro` no log, com o mesmo data_id e mais recente que a recusa.
  pagamentosNoMercadoPago.delete(pg)
  const semPagamento = await avisarEm('2026-12-29T15:00:00.000Z', pg)
  pagamentosNoMercadoPago.set(pg, recusado)
  const outroAmbiente = await avisarEm('2026-12-29T16:00:00.000Z', pg, { liveMode: true })
  pagamentosNoMercadoPago.set(pg, { ...recusado, status: 'refunded' })
  const estorno = await avisarEm('2026-12-29T17:00:00.000Z', pg)
  for (const r of [semPagamento, outroAmbiente, estorno]) assert.notEqual((await eventos(r.notificacaoId))[0].erro, null)
  assert.deepEqual(await noAdmin(c.grupoId), primeira)

  pagamentosNoMercadoPago.set(pg, recusado)
  await avisarEm('2026-12-30T15:00:00.000Z', pg)
  assert.deepEqual(await noAdmin(c.grupoId), { [c.mensalidadeId]: { em: new Date('2026-12-30T15:00:00.000Z'), motivo: MOTIVO } })
})

test('estorno de outro pagamento da mesma cobrança não tira do Admin a recusa pelo valor', async () => {
  const c = await cobranca('OutroEstorno')
  const recusado = pagamento(c.mensalidadeId, FORA_DO_PRAZO)
  await avisarEm('2026-12-30T15:00:00Z', recusado)
  await avisarEm('2026-12-31T15:00:00Z', pagamento(c.mensalidadeId, { status: 'refunded' }))
  assert.deepEqual(await ler(c.mensalidadeId), { ...ABERTA, mp_payment_id: recusado })
  assert.equal((await noAdmin(c.grupoId))[c.mensalidadeId]?.motivo, MOTIVO)
})

test('a recusa da loja A não aparece na cobrança da loja B nem na de outra Conta, e o admin_socio não lê a lista', async () => {
  const a = await cobranca('RecusaA')
  const daLojaB = await abrir(a.grupoId, await semearLoja(db, a.grupoId, nomeDeTeste(P, 'RecusaA', 'B')))
  const deOutraConta = await cobranca('RecusaOutra')
  await avisar(pagamento(a.mensalidadeId, FORA_DO_PRAZO))
  const doGrupoA = await noAdmin(a.grupoId)
  assert.equal(doGrupoA[a.mensalidadeId]?.motivo, MOTIVO)
  assert.equal(doGrupoA[daLojaB], null)
  assert.deepEqual(await noAdmin(deOutraConta.grupoId), { [deOutraConta.mensalidadeId]: null })
  usuarioDaSessao = { papel: 'admin_socio' }
  await assert.rejects(listarMensalidadesAction(), /Acesso restrito ao Admin Geral/)
})

test('cobrança baixada enquanto o pagamento recusado era processado mantém o número do pagamento que a baixou', async () => {
  const c = await cobranca('Corrida')
  const recusado = pagamento(c.mensalidadeId, FORA_DO_PRAZO)
  const outra = await sessaoQueSegura(url)
  try {
    // A rota lê a cobrança ainda aberta e, para guardar o recusado, espera esta baixa confirmar.
    await outra.travar(`update mensalidades set status = 'paga', pago_em = now(), mp_payment_id = 'baixa-em-paralelo' where id = $1`, [c.mensalidadeId])
    const resposta = avisar(recusado)
    await novoEsperando(outra, [outra.pid])
    await outra.soltar()
    assert.deepEqual((await resposta).corpo, { ok: true, acao: 'erro' })
    assert.equal((await ler(c.mensalidadeId)).mp_payment_id, 'baixa-em-paralelo')
  } finally {
    await outra.fim()
  }
})
