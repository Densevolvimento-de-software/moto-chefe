// Teste de banco: Postgres descartável. Tela de mensalidades do admin com a adesão (#804): a lista
// mostra a adesão pelo tipo, sem competência, com a loja bloqueada; o "Conferir agora" dá baixa nela
// pela mesma regra do webhook (aprovado, valor, ambiente) e desbloqueia; só o admin_geral usa.
// Lista por loja (#704, PR4): cada grupo aparece uma vez, com as suas lojas (o CD como loja que não paga; a desativada só com cobrança
// em aberto), se cada uma tem ficha e o valor mensal dela, as cobranças em aberto dela com o total do dia e se ela está bloqueada;
// grupo isento não bloqueia; a configuração do grupo não muda o valor mostrado.
// Fronteira mockada: sessão, Mercado Pago e next/cache.
import { after, before, beforeEach, mock, test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearAdesao, semearCd, semearContaBase, semearContaVazia, semearGrupoSemLoja, semearLoja, type Base } from '@/test/semear-conta'
import { hojeBrt } from '@/lib/data-venda'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'ADM804'
type Pagamento = { id: string; status: string; external_reference: string; transaction_amount: number; live_mode: boolean; date_created?: string }
let usuarioDaSessao: Record<string, unknown> = { papel: 'admin_geral' }
let pagamentosNoMercadoPago: Pagamento[] = []
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('@/lib/mercadopago/cliente', {
    namedExports: {
      buscarPagamentos: async (ref: string) => pagamentosNoMercadoPago.filter(p => p.external_reference === ref),
      consultarPagamento: async (id: string) => pagamentosNoMercadoPago.find(p => p.id === id),
      criarPreferencia: async () => { throw new Error('não usado') },
      expirarPreferencia: async () => {},
    },
  }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
type Actions = typeof import('./actions')
let listarMensalidadesAction: Actions['listarMensalidadesAction']
let conferirPagamentoAction: Actions['conferirPagamentoAction']
let situacaoMensalidade: typeof import('@/lib/mensalidade/bloqueio')['situacaoMensalidade']

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows
// Quem cai na /mensalidade por um grupo de uma loja só (a regra do sócio): é o que o teste lê de `bloqueado`.
const SOCIO = { papel: 'admin_socio', papelReal: 'admin_socio', lojaId: null }

let cnpjSeq = 0
async function grupoComAdesaoAberta(nome: string): Promise<Base & { adesaoId: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: `0000000085${String(++cnpjSeq).padStart(4, '0')}` })
  // Sem 1º acesso de propósito: a lista e o bloqueio não dependem dele, e assim o cron global de
  // cobranca-cron.db.test.ts, que roda em paralelo, não pega esta adesão para gerar link.
  await semearAdesao(db, g, { versao: 2 })
  const [a] = await linhas(sql`insert into mensalidades (grupo_id, tipo, competencia, valor, vencimento)
    values (${g.grupoId}, 'adesao', null, 399, '2026-11-09') returning id`)
  return { ...g, adesaoId: a.id }
}
const pagamento = (ref: string, o: Partial<Pagamento> = {}): Pagamento =>
  ({ id: `${P}-${ref}-${o.status ?? 'approved'}-${o.transaction_amount ?? 399}`, status: 'approved', external_reference: ref, transaction_amount: 399, live_mode: false, ...o })
const statusDa = async (id: string) => (await linhas(sql`select status from mensalidades where id = ${id}`))[0].status

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarMensalidadesAction, conferirPagamentoAction } = await import('./actions'))
  ;({ situacaoMensalidade } = await import('@/lib/mensalidade/bloqueio'))
})

beforeEach(() => { usuarioDaSessao = { papel: 'admin_geral' }; pagamentosNoMercadoPago = [] })

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('a lista do admin mostra a adesão pelo tipo, sem competência, no valor da taxa, e a loja bloqueada', async () => {
  const g = await grupoComAdesaoAberta('Lista')
  const linha = (await listarMensalidadesAction()).find(x => x.id === g.grupoId)
  assert.ok(linha)
  assert.equal(linha.lojas.length, 1)
  const [loja] = linha.lojas
  assert.deepEqual(loja.abertas.map(a => ({ id: a.id, tipo: a.tipo, competencia: a.competencia, total: a.total, temLink: a.temLink })),
    [{ id: g.adesaoId, tipo: 'adesao', competencia: null, total: 399, temLink: false }])
  assert.equal(loja.bloqueada, true)
})

test('"Conferir agora" acha o pagamento aprovado da adesão, dá baixa e o grupo deixa de estar bloqueado', async () => {
  const g = await grupoComAdesaoAberta('Paga')
  pagamentosNoMercadoPago = [pagamento(g.adesaoId)]
  assert.deepEqual(await conferirPagamentoAction(g.adesaoId), { ok: true, paga: true, motivo: 'Pagamento aprovado encontrado; baixa feita' })
  assert.equal(await statusDa(g.adesaoId), 'paga')
  assert.equal((await situacaoMensalidade(g.grupoId, [], SOCIO, new Date('2026-11-10T15:00:00Z'))).bloqueado, false)
})

test('"Conferir agora" com pagamento pendente ou menor que a taxa não dá baixa e diz por quê', async () => {
  const g = await grupoComAdesaoAberta('NaoPaga')
  pagamentosNoMercadoPago = [pagamento(g.adesaoId, { status: 'pending' }), pagamento(g.adesaoId, { transaction_amount: 300 })]
  const r = await conferirPagamentoAction(g.adesaoId)
  assert.ok(r.ok)
  assert.equal(r.paga, false)
  assert.match(r.motivo, /valor pago R\$ 300,00 menor que o devido R\$ 399,00/)
  assert.equal(await statusDa(g.adesaoId), 'aberta')
})

test('"Conferir agora" dá baixa no pagamento criado dentro do prazo, ainda que o link tenha sido refeito depois com encargos', async () => {
  const g = await semearContaBase(db, { prefixo: P, nome: 'NoPrazo', cnpj: cnpjDeTeste() })
  // Vence na sexta 25/12/2026, prazo 28/12; o link refeito em 30/12 gravou 8,25 de encargos.
  const [m] = await linhas(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, acrescimo, vencimento)
    values (${g.grupoId}, ${g.lojaId}, '2026-12', 399, 8.25, '2026-12-25') returning id`)
  pagamentosNoMercadoPago = [pagamento(m.id, { date_created: '2026-12-24T10:00:00.000-04:00' })]
  assert.deepEqual(await conferirPagamentoAction(m.id), { ok: true, paga: true, motivo: 'Pagamento aprovado encontrado; baixa feita' })
  assert.equal(await statusDa(m.id), 'paga')
})

test('quem não é admin_geral não confere a adesão de nenhum grupo', async () => {
  const g = await grupoComAdesaoAberta('SoAdmin')
  pagamentosNoMercadoPago = [pagamento(g.adesaoId)]
  usuarioDaSessao = { papel: 'admin_socio' }
  await assert.rejects(conferirPagamentoAction(g.adesaoId), /Acesso restrito ao Admin Geral/)
  await assert.rejects(listarMensalidadesAction(), /Acesso restrito ao Admin Geral/)
  assert.equal(await statusDa(g.adesaoId), 'aberta')
})

// ─── Lista por loja (#704, PR4) ──────────────────────────────────────────────
// Os grupos daqui ficam sem 1º acesso e, quando têm ficha, ela só entra por lojaId: o cron global de cobranca-cron.db.test.ts, que
// roda em paralelo, não os cobra nem os toca (`grupoQuePaga` exige o 1º acesso).
/** Dia em Brasília, `delta` dias a partir de hoje: a lista lê o dia de hoje e não aceita outro. */
const dia = (delta: number) => hojeBrt(new Date(Date.now() + delta * 86400_000))
const abrir = async (grupoId: string, lojaId: string, competencia: string, vencimento: string) => (await linhas(sql`
  insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento) values (${grupoId}, ${lojaId}, ${competencia}, 100, ${vencimento}) returning id`))[0].id as string
/**
 * Fixa o hoje numa segunda-feira útil: o vencimento de 10 dias antes cai numa sexta, também útil, e o atraso
 * conta 10 dias em qualquer dia em que o CI rode.
 */
const fixarHoje = (t: TestContext) => t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-14T15:00:00Z') })
const doGrupo = async (grupoId: string) => (await listarMensalidadesAction()).filter(x => x.id === grupoId)
const resumo = (l: Awaited<ReturnType<typeof doGrupo>>[number]['lojas'][number]) => ({
  nome: l.nome, tipo: l.tipo, ativa: l.ativa, paga: l.paga, valor: l.valor_mensal, bloqueada: l.bloqueada, abertas: l.abertas.map(a => [a.competencia, a.total]),
})

test('grupo de uma loja: o valor da ficha ligada, a cobrança com o total do dia e a loja bloqueada', async t => {
  fixarHoje(t)
  const g = await semearContaBase(db, { prefixo: P, nome: 'UmaLoja', cnpj: cnpjDeTeste() })
  await semearAdesao(db, g, { lojaId: g.lojaId, valorMensal: '499' })
  await abrir(g.grupoId, g.lojaId, '2026-11', dia(-10))
  const [linha, ...resto] = await doGrupo(g.grupoId)
  assert.deepEqual(resto, [])
  assert.equal(linha.isento, false)
  assert.equal(linha.primeiro_acesso_em, null)
  // R$ 100 vencidos há 10 dias: multa de 2% (2,00) e juros de 1% ao mês pro rata (0,33).
  assert.deepEqual(linha.lojas.map(resumo), [
    { nome: nomeDeTeste(P, 'UmaLoja', 'Loja'), tipo: 'loja', ativa: true, paga: true, valor: '499.00', bloqueada: true, abertas: [['2026-11', 102.33]] },
  ])
})

test('2 lojas e 1 CD, uma bloqueada: o grupo aparece uma vez, cada cobrança na sua loja, a loja sem ficha sem valor e o CD como loja que não paga', async t => {
  fixarHoje(t)
  const g = await semearContaBase(db, { prefixo: P, nome: 'Duas', cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'Duas', 'Segunda'))
  await semearCd(db, g.grupoId, nomeDeTeste(P, 'Duas', 'CD'))
  await semearAdesao(db, g, { lojaId: g.lojaId, valorMensal: '499' })
  await abrir(g.grupoId, g.lojaId, '2026-11', dia(-10))
  await abrir(g.grupoId, segunda, '2026-12', dia(5))
  const linhasDoGrupo = await doGrupo(g.grupoId)
  assert.equal(linhasDoGrupo.length, 1)
  const nome = (rotulo: string) => nomeDeTeste(P, 'Duas', rotulo)
  // As que pagam primeiro, cada grupo por nome: o CD fecha a lista.
  assert.deepEqual(linhasDoGrupo[0].lojas.map(resumo), [
    { nome: nome('Loja'), tipo: 'loja', ativa: true, paga: true, valor: '499.00', bloqueada: true, abertas: [['2026-11', 102.33]] },
    { nome: nome('Segunda'), tipo: 'loja', ativa: true, paga: true, valor: null, bloqueada: false, abertas: [['2026-12', 100]] },
    { nome: nome('CD'), tipo: 'cd', ativa: true, paga: false, valor: null, bloqueada: false, abertas: [] },
  ])
})

test('grupo isento não bloqueia: a cobrança vencida segue na lista, e a loja não fica bloqueada', async () => {
  const g = await semearContaBase(db, { prefixo: P, nome: 'Isento', cnpj: cnpjDeTeste() })
  await semearAdesao(db, g, { lojaId: g.lojaId })
  await abrir(g.grupoId, g.lojaId, '2026-11', dia(-10))
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${g.grupoId}, true)`)
  await db.execute(sql`update grupos set primeiro_acesso_em = now() - interval '60 days' where id = ${g.grupoId}`) // isento: o cron não o toca
  const [linha] = await doGrupo(g.grupoId)
  assert.equal(linha.isento, true)
  assert.ok(linha.primeiro_acesso_em, 'o dia do 1º acesso vem de Brasília')
  assert.deepEqual(linha.lojas.map(l => [l.bloqueada, l.abertas.length]), [[false, 1]])
})

test('grupo sem loja e grupo sem 1º acesso entram na lista, com as lojas vazias e a data nula', async () => {
  const semLoja = await semearGrupoSemLoja(db, await semearContaVazia(db, { prefixo: P, nome: 'SemLoja' }), { prefixo: P, nome: 'SemLoja', cnpj: cnpjDeTeste() })
  const [linha] = await doGrupo(semLoja)
  assert.deepEqual([linha.lojas, linha.primeiro_acesso_em, linha.isento], [[], null, false])
})

test('loja desativada só aparece com cobrança em aberto', async () => {
  const g = await semearContaBase(db, { prefixo: P, nome: 'Fechadas', cnpj: cnpjDeTeste() })
  const comCobranca = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'Fechadas', 'ComCobranca'))
  const sem = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'Fechadas', 'Sem'))
  await abrir(g.grupoId, comCobranca, '2026-12', dia(5))
  await db.execute(sql`update lojas set ativa = false where id in (${comCobranca}, ${sem})`)
  const [linha] = await doGrupo(g.grupoId)
  assert.deepEqual(linha.lojas.map(l => [l.nome, l.ativa, l.paga, l.abertas.length]),
    [[nomeDeTeste(P, 'Fechadas', 'Loja'), true, true, 0], [nomeDeTeste(P, 'Fechadas', 'ComCobranca'), false, false, 1]])
})

test('a loja diz se tem ficha: a ficha ligada sem valor mensal tem ficha e valor nulo, e a loja sem ficha não tem nem uma coisa nem outra', async () => {
  const g = await semearContaBase(db, { prefixo: P, nome: 'SemValor', cnpj: cnpjDeTeste() })
  await semearLoja(db, g.grupoId, nomeDeTeste(P, 'SemValor', 'Segunda'))
  await semearAdesao(db, g, { lojaId: g.lojaId, valorMensal: null })
  assert.deepEqual((await doGrupo(g.grupoId))[0].lojas.map(l => [l.nome, l.tem_ficha, l.valor_mensal]),
    [[nomeDeTeste(P, 'SemValor', 'Loja'), true, null], [nomeDeTeste(P, 'SemValor', 'Segunda'), false, null]])
})

test('o valor mostrado é o da ficha ligada à loja: a configuração do grupo não o muda nem o inventa para loja sem ficha', async () => {
  const comFicha = await semearContaBase(db, { prefixo: P, nome: 'Override', cnpj: cnpjDeTeste() })
  await semearAdesao(db, comFicha, { lojaId: comFicha.lojaId, valorMensal: '499' })
  await db.execute(sql`insert into mensalidade_config (grupo_id, valor_mensal) values (${comFicha.grupoId}, 999)`)
  const semFicha = await semearContaBase(db, { prefixo: P, nome: 'SoConfig', cnpj: cnpjDeTeste() })
  await db.execute(sql`insert into mensalidade_config (grupo_id, valor_mensal) values (${semFicha.grupoId}, 999)`)
  assert.deepEqual((await doGrupo(comFicha.grupoId))[0].lojas.map(l => l.valor_mensal), ['499.00'])
  assert.deepEqual((await doGrupo(semFicha.grupoId))[0].lojas.map(l => l.valor_mensal), [null])
})
