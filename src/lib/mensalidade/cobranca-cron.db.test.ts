// Teste de banco: Postgres descartável. Cron da cobrança com a adesão (#803): o regime antigo não
// muda (1ª mensalidade com a taxa, 30 dias após o 1º acesso); no regime novo a adesão sem link ganha
// o link e, enquanto ela não está paga, não há mensalidade; o e-mail do dia do vencimento é só da
// mensalidade. 1ª mensalidade do regime novo (#805): 30 dias após o dia (Brasília) do pagamento da
// adesão, sem taxa; sem cobrança de adesão (taxa zero), 30 dias após o 1º acesso.
// Recuperação da adesão (#804): cria a que faltou depois do 1º acesso, gera o link
// da que ficou sem (inclusive em grupo sem valor mensal) e manda o e-mail uma vez; isento, regime
// antigo e sem 1º acesso ficam de fora; um grupo com problema não para os outros (por exemplo, o de duas lojas
// pagantes, cuja adesão o 1º acesso não consegue criar: #704, 0256).
// Cobrança por loja (#704, PR2): só a loja com ficha ligada, ativa e de grupo ativo e não isento cobra; o valor vem da ficha
// (a configuração só vale para a isenção); a 1ª cobrança de uma loja ligada depois do 1º acesso conta da ligação; o rótulo
// do resultado, o título do Mercado Pago e os e-mails citam a loja. Aviso do dia do vencimento: ficha pela loja e grupo ativo.
// Ficha vinculada a um grupo antes de ele ter loja (#704): o cron a liga à loja única do grupo, se ela está ativa e o grupo não
// cobrou de outra loja, e cobra como em qualquer grupo de uma loja; a que segue sem loja, ou presa a loja desativada sem que outra
// loja do grupo cobre, aparece como erro no resultado (só em grupo ativo, não isento, com 1º acesso e com o que cobrar: o valor mensal,
// ou a taxa enquanto a adesão do grupo não foi criada ou está aberta sem link). A ficha ligada pela ação do admin (#704, PR4) cobra da
// data da ligação; o grupo desligado da ficha e ligado de novo depois de cobrar não a liga outra vez, e o cron não cobra a taxa de novo.
// Todos os testes que rodam o cron (global) ficam neste arquivo, para dois crons não rodarem ao mesmo
// tempo. Isso não isola dos outros arquivos: o cron daqui pega qualquer grupo com 1º acesso e adesão
// pendente. Os outros arquivos montam a adesão sem o 1º acesso (adesao-link, admin) ou, quando
// precisam do 1º acesso (adesao.db), não afirmam link nem e-mail.
// Fronteira mockada: Mercado Pago e e-mail.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearAdesao, semearContaBase, semearContaVazia, semearGrupoSemLoja, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'CRN803'
let emails: { para: string; assunto: string; texto: string }[] = []
let preferencias: { mensalidadeId: string; titulo: string }[] = []
// Simula outro caminho (1º acesso ou "Pagar") gravando o link enquanto o cron espera o Mercado Pago.
let durantePedido: ((mensalidadeId: string) => Promise<void>) | null = null
let emailsQueFalham: string[] = []
let adesoesSemMercadoPago: string[] = []
const mocks = [
  mock.module('@/lib/mercadopago/cliente', {
    namedExports: {
      criarPreferencia: async (p: { mensalidadeId: string; titulo: string }) => {
        preferencias = [...preferencias, { mensalidadeId: p.mensalidadeId, titulo: p.titulo }]
        await durantePedido?.(p.mensalidadeId)
        if (adesoesSemMercadoPago.includes(p.mensalidadeId)) throw new Error('Mercado Pago respondeu 503 em /checkout/preferences')
        return { id: `pref-${p.mensalidadeId}`, init_point: `https://mp.teste/${p.mensalidadeId}` }
      },
      expirarPreferencia: async () => {},
    },
  }),
  mock.module('@/lib/email', {
    namedExports: {
      enviarEmail: async (e: { para: string; assunto: string; texto: string }) => {
        if (emailsQueFalham.includes(e.para)) return { status: 'erro', id: null }
        emails = [...emails, { para: e.para, assunto: e.assunto, texto: e.texto }]
        return { status: 'enviado', id: 'x' }
      },
    },
  }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let gerarCobrancas: typeof import('@/lib/mensalidade/gerar')['gerarCobrancas']
let avisarVencimentos: typeof import('@/lib/mensalidade/gerar')['avisarVencimentos']
let recuperarAdesoes: typeof import('@/lib/mensalidade/adesao')['recuperarAdesoes']
let ligarFichaALoja: typeof import('@/lib/mensalidade/ligar-loja')['ligarFichaALoja']

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

// 1º acesso em 09/11/2026 (Brasília); o cron roda em 29/11, a 10 dias do 1º vencimento (09/12).
const ACESSO = new Date('2026-11-09T15:00:00Z')
const CRON = new Date('2026-11-29T15:00:00Z')

let cnpjSeq = 0
async function grupoComAcesso(nome: string, versao: 1 | 2): Promise<Base & { email: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: `0000000082${String(++cnpjSeq).padStart(4, '0')}` })
  const email = `${nome.toLowerCase()}-${P.toLowerCase()}@teste.invalid`
  await semearAdesao(db, g, { email, versao, lojaId: g.lojaId })
  const { registrarPrimeiroAcesso } = await import('@/lib/primeiro-acesso')
  await registrarPrimeiroAcesso(g.grupoId, ACESSO)
  return { ...g, email }
}

const cobrancasDo = (grupoId: string) => linhas(sql`
  select tipo, competencia, valor::text, vencimento::text, link_pagamento is not null as tem_link
  from mensalidades where grupo_id = ${grupoId} order by tipo, vencimento`)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ gerarCobrancas, avisarVencimentos } = await import('@/lib/mensalidade/gerar'))
  ;({ recuperarAdesoes } = await import('@/lib/mensalidade/adesao'))
  ;({ ligarFichaALoja } = await import('@/lib/mensalidade/ligar-loja'))
})

beforeEach(() => { emails = []; preferencias = []; durantePedido = null; emailsQueFalham = []; adesoesSemMercadoPago = [] })

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('regime antigo sem mudança: 1ª mensalidade com a taxa, 30 dias após o 1º acesso, sem adesão', async () => {
  const g = await grupoComAcesso('Antigo', 1)
  await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '898.00', vencimento: '2026-12-09', tem_link: true }])
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.assunto), ['Mensalidade do MOVA: R$ 898,00, vence em 09/12/2026'])
})

test('regime novo: o cron não gera mensalidade e dá o link que faltou à adesão, com o e-mail de adesão', async () => {
  const g = await grupoComAcesso('Novo', 2)
  await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDo(g.grupoId),
    [{ tipo: 'adesao', competencia: null, valor: '399.00', vencimento: '2026-11-09', tem_link: true }])
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.assunto), ['Adesão ao MOVA: R$ 399,00'])
})

test('o e-mail do dia do vencimento não vai para a adesão', async () => {
  const g = await grupoComAcesso('Aviso', 2)
  await avisarVencimentos(ACESSO)
  assert.deepEqual(emails.filter(e => e.para === g.email), [])
})

test('adesão cujo link outro caminho gravou enquanto o cron esperava o Mercado Pago: o cron não sobrescreve nem manda e-mail', async () => {
  const g = await grupoComAcesso('Perdeu', 2)
  durantePedido = async id => {
    await db.execute(sql`update mensalidades set link_pagamento = 'https://mp.teste/outro' where id = ${id} and grupo_id = ${g.grupoId}`)
  }
  await gerarCobrancas(CRON)
  assert.deepEqual((await linhas(sql`select link_pagamento from mensalidades where grupo_id = ${g.grupoId}`)).map(l => l.link_pagamento), ['https://mp.teste/outro'])
  assert.deepEqual(emails.filter(e => e.para === g.email), [])
})

// ─── #804: o cron recupera a adesão ───────────────────────────────────────────
// 1º acesso em 09/11/2026 às 22h de Brasília (já 10/11 no UTC); o cron roda dias depois.
const ACESSO_804 = '2026-11-10T01:00:00Z'
const CRON_804 = new Date('2026-11-20T15:00:00Z')

async function grupoSemAdesao(nome: string, o: Parameters<typeof semearAdesao>[2] & { comAcesso?: boolean } = {}): Promise<Base & { email: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: `0000000084${String(++cnpjSeq).padStart(4, '0')}` })
  const email = `adesao-${P.toLowerCase()}-${nome.toLowerCase()}@teste.invalid`
  await semearAdesao(db, g, { email, versao: 2, lojaId: g.lojaId, ...o })
  // 1º acesso gravado sem a adesão: o estado que o cron precisa recuperar.
  if (o.comAcesso !== false) await db.execute(sql`update grupos set primeiro_acesso_em = ${ACESSO_804} where id = ${g.grupoId}`)
  return { ...g, email }
}
const adesoesDo = (grupoId: string) => linhas(sql`
  select id, valor::text, vencimento::text, status, link_pagamento is not null as tem_link
  from mensalidades where grupo_id = ${grupoId} and tipo = 'adesao'`)
const abrirAdesaoSemLink = async (grupoId: string) => (await linhas(sql`insert into mensalidades (grupo_id, tipo, competencia, valor, vencimento)
  values (${grupoId}, 'adesao', null, 399, '2026-11-09') returning id`))[0].id as string
const rotuloDa = (g: Base) => `${nomeDeTeste(P, g.nome)} — ${nomeDeTeste(P, g.nome, 'Loja')}`
const resultadoDo = (r: Awaited<ReturnType<typeof gerarCobrancas>>, g: Base) => r.filter(x => x.grupo === `${rotuloDa(g)} (adesão)`)

test('1º acesso sem adesão: o cron cria uma (taxa da ficha, vence no dia de Brasília em que o cron a cria, e não no do 1º acesso), gera o link e manda um e-mail; de novo, nada muda', async () => {
  const g = await grupoSemAdesao('Faltou')
  await gerarCobrancas(CRON_804)
  await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(({ valor, vencimento, status, tem_link }) => ({ valor, vencimento, status, tem_link })),
    [{ valor: '399.00', vencimento: '2026-11-20', status: 'aberta', tem_link: true }])
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.assunto), ['Adesão ao MOVA: R$ 399,00'])
})

test('o cron não cria adesão para taxa zero ou vazia, contrato v1, v2 não assinado, sem 1º acesso, grupo isento ou inativo', async () => {
  const casos = [
    ['Zero', { taxa: '0' }], ['Vazia', { taxa: null }], ['V1', { versao: 1 as const }],
    ['V2Pendente', { statusContrato: 'pendente' }], ['SemAcesso', { comAcesso: false }],
  ] as const
  const gs = await Promise.all(casos.map(([nome, o]) => grupoSemAdesao(nome, o)))
  const isento = await grupoSemAdesao('Isento')
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
  const inativo = await grupoSemAdesao('Inativo')
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  await gerarCobrancas(CRON_804)
  for (const g of [...gs, isento, inativo]) assert.deepEqual(await adesoesDo(g.grupoId), [], g.nome)
})

test('adesão aberta sem link em grupo sem valor mensal: o cron gera o link e manda o e-mail', async () => {
  const g = await grupoSemAdesao('SemMensal', { valorMensal: null })
  const id = await abrirAdesaoSemLink(g.grupoId)
  await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => [a.id, a.tem_link]), [[id, true]])
  assert.equal(emails.filter(e => e.para === g.email).length, 1)
})

test('adesão aberta sem link de grupo isento: o cron não gera link nem manda e-mail', async () => {
  const g = await grupoSemAdesao('IsentoComAdesao')
  await abrirAdesaoSemLink(g.grupoId)
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${g.grupoId}, true)`)
  await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => a.tem_link), [false])
  assert.deepEqual(emails.filter(e => e.para === g.email), [])
})

test('falha do e-mail aparece no resultado do cron, com o link já gravado', async () => {
  const g = await grupoSemAdesao('EmailFalha')
  emailsQueFalham = [g.email]
  const r = await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => a.tem_link), [true])
  assert.match(resultadoDo(r, g).map(x => x.erro ?? '').join(';'), /e-mail erro/)
})

test('Mercado Pago falha só para um grupo: o erro fica nele e o outro ganha o link', async () => {
  const quebrado = await grupoSemAdesao('MpQuebrado')
  const bom = await grupoSemAdesao('MpBom')
  adesoesSemMercadoPago = [await abrirAdesaoSemLink(quebrado.grupoId)]
  await abrirAdesaoSemLink(bom.grupoId)
  const r = await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(quebrado.grupoId)).map(a => a.tem_link), [false])
  assert.match(resultadoDo(r, quebrado).map(x => x.erro ?? '').join(';'), /503/)
  assert.deepEqual((await adesoesDo(bom.grupoId)).map(a => a.tem_link), [true])
  assert.equal(emails.filter(e => e.para === bom.email).length, 1)
})

test('grupo de duas lojas, com a adesão da outra loja já gravada (a unique por grupo ainda vale): a adesão da loja da ficha não nasce, o erro aparece no resultado dela e o outro grupo ganha a sua', async () => {
  const duas = await grupoSemAdesao('DuasLojas')
  const segunda = await semearLoja(db, duas.grupoId, nomeDeTeste(P, 'DuasLojas', 'Segunda'))
  await db.execute(sql`insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento)
    values (${duas.grupoId}, ${segunda}, 'adesao', null, 399, '2026-11-09')`)
  const bom = await grupoSemAdesao('UmaLojaBoa')
  const r = await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(duas.grupoId)).map(a => a.tem_link), [false], 'só a da outra loja, que não tem ficha: o cron não a toca')
  assert.equal(resultadoDo(r, duas).filter(x => x.erro).length, 1)
  assert.deepEqual((await adesoesDo(bom.grupoId)).map(a => a.tem_link), [true])
})

test('Conta A x Conta B, as duas sem adesão: cada grupo ganha a sua, com o link dela, e cada ficha recebe um e-mail', async () => {
  const a = await grupoSemAdesao('ContaA', { taxa: '399' })
  const b = await grupoSemAdesao('ContaB', { taxa: '599' })
  await gerarCobrancas(CRON_804)
  const [adesaoA] = await adesoesDo(a.grupoId)
  const [adesaoB] = await adesoesDo(b.grupoId)
  assert.deepEqual([adesaoA.valor, adesaoB.valor], ['399.00', '599.00'])
  assert.deepEqual(await linhas(sql`select grupo_id, link_pagamento from mensalidades where id in (${adesaoA.id}, ${adesaoB.id}) order by valor`),
    [{ grupo_id: a.grupoId, link_pagamento: `https://mp.teste/${adesaoA.id}` }, { grupo_id: b.grupoId, link_pagamento: `https://mp.teste/${adesaoB.id}` }])
  assert.deepEqual(emails.filter(e => e.para === a.email || e.para === b.email).map(e => [e.para, e.assunto]).sort(),
    [[a.email, 'Adesão ao MOVA: R$ 399,00'], [b.email, 'Adesão ao MOVA: R$ 599,00']].sort())
})

// ─── #805: 1ª mensalidade do regime novo conta do pagamento da adesão ─────────
const cobrancasDoGrupo = (grupoId: string) => linhas(sql`
  select tipo, competencia, valor::text, taxa_implantacao::text as taxa, vencimento::text
  from mensalidades where grupo_id = ${grupoId} and tipo = 'mensalidade' order by vencimento`)

test('regime novo com a adesão paga: 1ª mensalidade 30 dias após o dia (Brasília) do pagamento, só o valor mensal, na janela de 10 dias', async () => {
  const g = await grupoComAcesso('NovoPago', 2) // 1º acesso em 09/11
  // Pago às 22h de Brasília de 12/11 (já 13/11 no UTC): a 1ª vence em 12/12, não em 09/12.
  await db.execute(sql`update mensalidades set status = 'paga', pago_em = '2026-11-13T01:00:00Z' where grupo_id = ${g.grupoId} and tipo = 'adesao'`)
  await gerarCobrancas(new Date('2026-12-01T15:00:00Z'))
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId), [], 'a 11 dias do vencimento, ainda nada')
  await gerarCobrancas(new Date('2026-12-02T15:00:00Z'))
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '499.00', taxa: '0.00', vencimento: '2026-12-12' }])
})

test('regime novo sem cobrança de adesão (taxa da ficha zero): 1ª mensalidade 30 dias após o 1º acesso, sem taxa', async () => {
  const g = await grupoSemAdesao('NovoTaxaZero', { taxa: '0' }) // 1º acesso 09/11 22h BRT
  await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '499.00', taxa: '0.00', vencimento: '2026-12-09' }])
  // Sem taxa não há adesão a recuperar: o cron de recuperação não devolve o grupo nem cria a linha.
  assert.equal((await recuperarAdesoes(CRON)).some(r => r.grupo.includes('NovoTaxaZero')), false)
  assert.deepEqual(await adesoesDo(g.grupoId), [])
})

test('regime novo com taxa, adesão ainda não criada: o cron cria a adesão e não gera mensalidade do 1º acesso', async () => {
  const g = await grupoSemAdesao('NovoAdesaoFaltando') // taxa 399, 1º acesso gravado, sem a adesão
  await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId), [])
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => a.status), ['aberta'])
})

test('adesão aberta e taxa da ficha zerada depois: continua sem mensalidade enquanto a adesão estiver aberta', async () => {
  const g = await grupoComAcesso('NovoTaxaZeradaDepois', 2) // adesão de 399 aberta
  await db.execute(sql`update adesoes_mova set taxa_implantacao = 0 where grupo_id = ${g.grupoId}`)
  await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId), [])
})

// ─── #704: a cobrança é da loja ───────────────────────────────────────────────
const lojaDe = (g: Base) => nomeDeTeste(P, g.nome, 'Loja')
const idsDe = async (grupoId: string) => (await linhas(sql`select id from mensalidades where grupo_id = ${grupoId}`)).map(l => l.id as string)
const lojasDasCobrancasDo = async (grupoId: string) => (await linhas(sql`select distinct loja_id from mensalidades where grupo_id = ${grupoId}`)).map(l => l.loja_id as string)

test('grupo de uma loja: 1ª mensalidade com a taxa, 30 dias após o 1º acesso, e o rótulo do resultado, o título do Mercado Pago e o e-mail citam a loja', async () => {
  const g = await grupoComAcesso('UmaLoja', 1)
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(r.filter(x => x.grupo === rotuloDa(g)), [{ grupo: rotuloDa(g), criadas: 1, links: 1 }])
  assert.deepEqual(await cobrancasDo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '898.00', vencimento: '2026-12-09', tem_link: true }])
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [g.lojaId])
  const ids = await idsDe(g.grupoId)
  assert.deepEqual(preferencias.filter(p => ids.includes(p.mensalidadeId)).map(p => p.titulo), [`Mensalidade MOVA 2026-12 — ${lojaDe(g)}`])
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.texto.split('\n\n')[1]),
    [`A mensalidade do MOVA da loja ${lojaDe(g)} (${nomeDeTeste(P, g.nome)}), no valor de R$ 898,00, vence em 09/12/2026.`])
})

test('só a loja com ficha ligada cobra: a outra loja do grupo sem ficha e o CD ficam sem cobrança', async () => {
  const g = await grupoComAcesso('SoUma', 1)
  await semearLoja(db, g.grupoId, nomeDeTeste(P, 'SoUma', 'SemFicha'))
  await db.execute(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values (${nomeDeTeste(P, 'SoUma', 'CD')}, 'C', 'R', ${g.grupoId}, 'cd')`)
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [g.lojaId])
  assert.deepEqual(r.filter(x => x.grupo.startsWith(nomeDeTeste(P, g.nome))).map(x => [x.grupo, x.criadas, x.erro]), [[rotuloDa(g), 1, undefined]])
})

test('loja única do grupo desativada, com a ficha nela: nada é cobrado e o resultado avisa que a ficha não foi cobrada, ainda que outro grupo cobre', async () => {
  const g = await grupoComAcesso('Desativada', 1)
  const outro = await grupoComAcesso('OutroCobrando', 1) // a loja ativa de outro grupo não faz o grupo de g "cobrar"
  await db.execute(sql`update lojas set ativa = false where id = ${g.lojaId}`)
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDo(g.grupoId), [])
  assert.equal((await cobrancasDo(outro.grupoId)).length, 1)
  assert.deepEqual(r.filter(x => x.grupo.startsWith(nomeDeTeste(P, g.nome))).map(x => x.erro),
    [`adesão de ${g.nome} ligada à loja desativada ${lojaDe(g)}: não foi cobrada`])
})

test('grupo desativado não gera cobrança, mesmo com a ficha ligada à loja ativa', async () => {
  const g = await grupoComAcesso('GrupoInativo', 1)
  await db.execute(sql`update grupos set ativo = false where id = ${g.grupoId}`)
  await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDo(g.grupoId), [])
})

test('o valor e a taxa vêm da ficha da loja, mesmo com outro valor na configuração do grupo; a isenção segue do grupo', async () => {
  const g = await grupoComAcesso('Override', 1)
  await db.execute(sql`insert into mensalidade_config (grupo_id, valor_mensal, taxa_implantacao, isento) values (${g.grupoId}, 999, 777, false)`)
  const isento = await grupoComAcesso('Isenta', 1)
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
  await gerarCobrancas(CRON)
  assert.deepEqual((await cobrancasDo(g.grupoId)).map(c => c.valor), ['898.00'], '499 mensal + 399 de taxa da ficha, não 999 + 777 da configuração')
  assert.deepEqual(await cobrancasDo(isento.grupoId), [])
})

test('grupo de duas lojas, com a mensalidade da competência já gravada na outra loja (a unique por grupo ainda vale): o cron mostra o erro e não cria a da loja da ficha', async () => {
  const g = await grupoComAcesso('Colide', 1)
  const outra = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'Colide', 'Outra'))
  await db.execute(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento) values (${g.grupoId}, ${outra}, '2026-12', 100, '2026-12-09')`)
  const r = await gerarCobrancas(CRON)
  const dela = r.filter(x => x.grupo === rotuloDa(g))
  assert.equal(dela.length, 1)
  assert.equal(dela[0].criadas, 0)
  assert.ok(dela[0].erro, 'a colisão com a unique por grupo aparece no resultado, não some calada')
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [outra])
})

test('ficha ligada à loja depois do 1º acesso do grupo: a 1ª mensalidade conta da ligação, sem retroativas', async () => {
  const g = await grupoSemAdesao('LigadaDepois', { taxa: '0' })
  // O grupo teve o 1º acesso em 01/08; a ficha só foi ligada à loja em 20/11. Sem taxa, a 1ª mensalidade vence 30 dias depois: 20/12.
  await db.execute(sql`update grupos set primeiro_acesso_em = '2026-08-01T15:00:00Z' where id = ${g.grupoId}`)
  await db.execute(sql`update adesoes_mova set loja_ligada_em = '2026-11-20T15:00:00Z' where grupo_id = ${g.grupoId}`)
  await gerarCobrancas(new Date('2026-12-12T15:00:00Z'))
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '499.00', taxa: '0.00', vencimento: '2026-12-20' }])
})

// ─── #704: aviso do dia do vencimento ─────────────────────────────────────────
// Dia sem outra cobrança vencendo nos demais arquivos: só as linhas daqui entram no aviso.
const DIA_DO_AVISO = new Date('2031-03-15T15:00:00Z')
const cobrancaVencendoNoAviso = (grupoId: string, lojaId?: string) => db.execute(sql`
  insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento)
  values (${grupoId}, ${lojaId ?? sql`null`}, '2031-03', 499, '2031-03-15')`)
const avisadaEm = async (grupoId: string) => (await linhas(sql`select aviso_vencimento_em from mensalidades where grupo_id = ${grupoId}`))[0].aviso_vencimento_em

test('aviso do vencimento: o e-mail vai para a ficha da loja e diz de qual loja é a mensalidade', async () => {
  const g = await grupoComAcesso('Aviso', 1)
  await cobrancaVencendoNoAviso(g.grupoId)
  const r = await avisarVencimentos(DIA_DO_AVISO)
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.texto.split('\n\n')[1]),
    [`A mensalidade do MOVA da loja ${lojaDe(g)} (${nomeDeTeste(P, g.nome)}), de R$ 499,00, vence hoje. Sem pagamento, o acesso é suspenso no 6º dia após o vencimento.`])
  assert.deepEqual(r.falhas, [])
})

test('aviso do vencimento: grupo desativado não recebe e a cobrança dele não é marcada como avisada', async () => {
  const g = await grupoComAcesso('AvisoInativo', 1)
  await cobrancaVencendoNoAviso(g.grupoId)
  await db.execute(sql`update grupos set ativo = false where id = ${g.grupoId}`)
  await avisarVencimentos(DIA_DO_AVISO)
  assert.deepEqual(emails.filter(e => e.para === g.email), [])
  assert.equal(await avisadaEm(g.grupoId), null)
})

test('aviso do vencimento: a ficha é a da loja da cobrança; cobrança de outra loja do grupo, sem ficha ligada, não vai para a ficha da loja vizinha', async () => {
  const g = await grupoComAcesso('AvisoLoja', 1)
  const outra = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'AvisoLoja', 'Outra'))
  await cobrancaVencendoNoAviso(g.grupoId, outra)
  const r = await avisarVencimentos(DIA_DO_AVISO)
  assert.deepEqual(emails.filter(e => e.para === g.email), [])
  assert.deepEqual(r.falhas.filter(f => f.startsWith(nomeDeTeste(P, g.nome))), [`${nomeDeTeste(P, g.nome)} — ${nomeDeTeste(P, g.nome, 'Outra')} 2031-03: adesão sem e-mail`])
})

// ─── #704: ficha vinculada ao grupo antes de ele ter loja ─────────────────────
// O admin_geral vincula a ficha a um grupo que ainda não tem loja; a loja nasce depois (em /admin/lojas) e a ficha segue sem loja
// até o cron (ou o 1º acesso) ligá-la à loja única do grupo; a cobrança sai como a de qualquer grupo de uma loja.
type OpcoesFichaSemLoja = Parameters<typeof semearAdesao>[2] & { lojas?: number; acesso?: string | null }
async function grupoComFichaSemLoja(nome: string, o: OpcoesFichaSemLoja = {}) {
  const { lojas = 1, acesso = ACESSO.toISOString(), ...ficha } = o
  const contaId = await semearContaVazia(db, { prefixo: P, nome })
  const grupoId = await semearGrupoSemLoja(db, contaId, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  const g = { prefixo: P, nome, contaId, grupoId }
  const email = `ficha-${P.toLowerCase()}-${nome.toLowerCase()}@teste.invalid`
  const fichaId = await semearAdesao(db, g, { email, versao: 1, ...ficha })
  const lojaIds: string[] = []
  for (let i = 0; i < lojas; i++) lojaIds.push(await semearLoja(db, grupoId, nomeDeTeste(P, nome, i === 0 ? 'Loja' : `Loja ${i + 1}`)))
  if (acesso) await db.execute(sql`update grupos set primeiro_acesso_em = ${acesso} where id = ${grupoId}`)
  return { ...g, lojaId: lojaIds[0], lojaIds, fichaId, email }
}
const fichaDa = async (id: string) => (await linhas(sql`select loja_id, loja_ligada_em is not null as ligada from adesoes_mova where id = ${id}`))[0]
const linhasDoGrupo = (r: Awaited<ReturnType<typeof gerarCobrancas>>, nome: string) => r.filter(x => x.grupo === nomeDeTeste(P, nome))

test('regime antigo: o cron liga a ficha à loja única e cria a 1ª mensalidade com a taxa, 30 dias após o 1º acesso, sem data de ligação', async () => {
  const g = await grupoComFichaSemLoja('LigaAntigo')
  const r = await gerarCobrancas(CRON)
  // Os números do teste "regime antigo sem mudança": 1ª mensalidade com a taxa, 30 dias após o 1º acesso.
  assert.deepEqual(await cobrancasDo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '898.00', vencimento: '2026-12-09', tem_link: true }])
  assert.deepEqual(r.filter(x => x.grupo === rotuloDa(g)), [{ grupo: rotuloDa(g), criadas: 1, links: 1 }])
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [g.lojaId])
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.assunto), ['Mensalidade do MOVA: R$ 898,00, vence em 09/12/2026'])
  // Sem data de ligação: a cobrança conta do 1º acesso.
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: g.lojaId, ligada: false })
  assert.deepEqual(linhasDoGrupo(r, g.nome), [], 'ficha que ganhou loja não vira erro')
})

test('regime novo: o cron liga a ficha à loja única e cria a adesão da loja, com a taxa da ficha', async () => {
  const g = await grupoComFichaSemLoja('LigaNovo', { versao: 2, acesso: ACESSO_804 })
  await gerarCobrancas(CRON_804)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(({ valor, vencimento, status, tem_link }) => ({ valor, vencimento, status, tem_link })),
    [{ valor: '399.00', vencimento: '2026-11-20', status: 'aberta', tem_link: true }])
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [g.lojaId])
  assert.deepEqual(emails.filter(e => e.para === g.email).map(e => e.assunto), ['Adesão ao MOVA: R$ 399,00'])
})

test('ficha ligada pela ação do admin depois do 1º acesso do grupo: a data da ligação entra na conta e o cron não cobra o que já passou', async () => {
  const g = await grupoComFichaSemLoja('LigaPelaAcao', { lojas: 2, versao: 2, taxa: '0', acesso: '2026-08-01T15:00:00Z' })
  const admin = await semearUsuario(db, g, { papel: 'admin_geral', semLoja: true })
  assert.deepEqual(await ligarFichaALoja({ adesaoId: g.fichaId, lojaId: g.lojaIds[1], usuarioId: admin }, db, new Date('2026-11-20T15:00:00Z')), { ok: true })
  // Sem taxa, a 1ª mensalidade vence 30 dias depois da ligação (20/11): 20/12. Do 1º acesso (01/08) seriam cinco, de agosto a dezembro.
  const r = await gerarCobrancas(new Date('2026-12-12T15:00:00Z'))
  assert.deepEqual(await cobrancasDoGrupo(g.grupoId), [{ tipo: 'mensalidade', competencia: '2026-12', valor: '499.00', taxa: '0.00', vencimento: '2026-12-20' }])
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [g.lojaIds[1]])
  assert.deepEqual(linhasDoGrupo(r, g.nome), [], 'ficha ligada não vira erro')
})

test('contrato antigo, grupo desligado da ficha e ligado de novo depois de cobrar: a ligação à loja é recusada e o cron não cobra a taxa outra vez', async () => {
  const g = await grupoComFichaSemLoja('Religa', { lojas: 2, versao: 1 }) // contrato antigo: a taxa vai na 1ª mensalidade
  const admin = await semearUsuario(db, g, { papel: 'admin_geral', semLoja: true })
  const ligar = (lojaId: string, quando: Date) => ligarFichaALoja({ adesaoId: g.fichaId, lojaId, usuarioId: admin }, db, quando)
  assert.deepEqual(await ligar(g.lojaIds[0], ACESSO), { ok: true })
  await gerarCobrancas(CRON)
  await db.execute(sql`update mensalidades set status = 'paga', pago_em = '2026-12-09T15:00:00Z' where grupo_id = ${g.grupoId}`)
  // Em Adesões, desligar o grupo e ligar de novo: o gatilho da 0256 solta a ficha da loja (são 2 lojas, nenhuma é a única).
  await db.execute(sql`update adesoes_mova set grupo_id = null where id = ${g.fichaId}`)
  await db.execute(sql`update adesoes_mova set grupo_id = ${g.grupoId} where id = ${g.fichaId}`)
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: null, ligada: false })

  assert.deepEqual(await ligar(g.lojaIds[0], new Date('2026-12-15T15:00:00Z')),
    { ok: false, erro: 'Este grupo já tem cobrança de uma loja que ficou sem ficha. Ligar por aqui erraria a cobrança: o acerto é no banco, com o time técnico.' })
  // Ligada em 15/12, a 1ª mensalidade nova venceria em 14/01 e levaria a taxa de novo: R$ 898, não R$ 499.
  const r = await gerarCobrancas(new Date('2027-01-05T15:00:00Z'))
  assert.deepEqual((await cobrancasDo(g.grupoId)).map(c => [c.competencia, c.valor]), [['2026-12', '898.00']], 'só a 1ª, sem 2ª taxa')
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: null, ligada: false })
  assert.deepEqual(linhasDoGrupo(r, g.nome).map(x => x.erro), [`adesão de ${g.nome} sem loja: não foi cobrada`], 'o cron segue avisando que a ficha não cobra')
})

test('grupo de duas lojas pagantes e ficha sem loja: nada é cobrado, e o resultado diz o grupo e que a ficha está sem loja e não foi cobrada', async () => {
  const g = await grupoComFichaSemLoja('DuasPagantes', { lojas: 2 })
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(await cobrancasDo(g.grupoId), [])
  const dele = linhasDoGrupo(r, g.nome)
  assert.equal(dele.length, 1, JSON.stringify(dele))
  assert.deepEqual({ criadas: dele[0].criadas, links: dele[0].links }, { criadas: 0, links: 0 })
  assert.match(dele[0].erro ?? '', /adesão de DuasPagantes sem loja: não foi cobrada/)
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: null, ligada: false })
  assert.deepEqual(emails.filter(e => e.para === g.email), [])
})

test('ficha sem loja que não cobra não vira erro: grupo isento, desativado, sem 1º acesso, sem valor mensal (contrato v1) ou sem valor mensal e com taxa zero ou vazia (v2)', async () => {
  const isento = await grupoComFichaSemLoja('SemLojaIsento', { lojas: 2 })
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
  const inativo = await grupoComFichaSemLoja('SemLojaInativo', { lojas: 2 })
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const semAcesso = await grupoComFichaSemLoja('SemLojaSemAcesso', { lojas: 2, acesso: null })
  const semValor = await grupoComFichaSemLoja('SemLojaSemValor', { lojas: 2, valorMensal: null })
  const taxaZero = await grupoComFichaSemLoja('SemLojaTaxaZero', { lojas: 2, valorMensal: null, versao: 2, taxa: '0' })
  const taxaVazia = await grupoComFichaSemLoja('SemLojaTaxaVazia', { lojas: 2, valorMensal: null, versao: 2, taxa: null })
  const devendo = await grupoComFichaSemLoja('SemLojaDevendo', { lojas: 2 }) // o mesmo grupo, sem nenhuma das exceções
  const r = await gerarCobrancas(CRON)
  for (const g of [isento, inativo, semAcesso, semValor, taxaZero, taxaVazia]) assert.deepEqual(linhasDoGrupo(r, g.nome), [], g.nome)
  assert.equal(linhasDoGrupo(r, devendo.nome).length, 1)
})

test('ficha sem valor mensal, com contrato v2 e taxa, também vira erro: sem loja ou ligada a loja desativada', async () => {
  const semLoja = await grupoComFichaSemLoja('SoAdesaoSemLoja', { lojas: 2, versao: 2, valorMensal: null })
  const desativada = await grupoSemAdesao('SoAdesaoDesativada', { valorMensal: null }) // ficha v2 ligada à loja do grupo
  await db.execute(sql`update lojas set ativa = false where id = ${desativada.lojaId}`)
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(linhasDoGrupo(r, semLoja.nome).map(x => x.erro), ['adesão de SoAdesaoSemLoja sem loja: não foi cobrada'])
  assert.deepEqual(linhasDoGrupo(r, desativada.nome).map(x => x.erro),
    [`adesão de ${desativada.nome} ligada à loja desativada ${lojaDe(desativada)}: não foi cobrada`])
  assert.deepEqual(await adesoesDo(desativada.grupoId), [], 'a loja desativada não gera a adesão')
})

// A adesão do grupo (a única da unique por grupo) já saiu: a ficha sem valor mensal não tem mais o que cobrar (#704, PR4). Aberta e
// sem link ainda não: o cron só pede o link da adesão de ficha ligada, então o aviso é o que resta.
const adesaoJaCriada = (g: { grupoId: string; lojaId: string }, status = 'aberta', link: string | null = 'https://mp.teste/ja-criada') => db.execute(sql`
  insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento, status, link_pagamento)
  values (${g.grupoId}, ${g.lojaId}, 'adesao', null, 399, '2026-11-09', ${status}, ${link})`)

test('ficha sem valor mensal cuja adesão do grupo já saiu (paga, cancelada ou com link) não vira erro, sem loja ou em loja desativada; sem a adesão, ou com só uma mensalidade, ainda vira', async () => {
  const comLink = await grupoComFichaSemLoja('JaAdesaoComLink', { lojas: 2, versao: 2, valorMensal: null })
  await adesaoJaCriada(comLink)
  const cancelada = await grupoComFichaSemLoja('JaAdesaoCancelada', { lojas: 2, versao: 2, valorMensal: null })
  await adesaoJaCriada(cancelada, 'cancelada', null)
  const desativada = await grupoSemAdesao('JaAdesaoDesativada', { valorMensal: null })
  await adesaoJaCriada(desativada, 'paga', null)
  await db.execute(sql`update lojas set ativa = false where id = ${desativada.lojaId}`)
  const semAdesao = await grupoComFichaSemLoja('SemAdesaoNenhuma', { lojas: 2, versao: 2, valorMensal: null }) // o mesmo caso, sem a adesão
  const soMensalidade = await grupoComFichaSemLoja('SoMensalidade', { lojas: 2, versao: 2, valorMensal: null }) // paga, mas não é a adesão
  await db.execute(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento, status)
    values (${soMensalidade.grupoId}, ${soMensalidade.lojaId}, '2026-11', 100, '2026-11-09', 'paga')`)
  const r = await gerarCobrancas(CRON)
  for (const g of [comLink, cancelada, desativada]) assert.deepEqual(linhasDoGrupo(r, g.nome), [], g.nome)
  for (const g of [semAdesao, soMensalidade]) assert.equal(linhasDoGrupo(r, g.nome).length, 1, g.nome)
})

test('ficha sem valor mensal e adesão aberta sem link (o Mercado Pago falhou): o aviso continua, porque o cron não pede o link de ficha sem loja', async () => {
  const g = await grupoComFichaSemLoja('JaAdesaoSemLink', { lojas: 2, versao: 2, valorMensal: null })
  await adesaoJaCriada(g, 'aberta', null)
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(linhasDoGrupo(r, g.nome).map(x => x.erro), [`adesão de ${g.nome} sem loja: não foi cobrada`])
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => a.tem_link), [false], 'ninguém pediu o link: só o "Pagar" do sócio resolve')
})

test('ficha com valor mensal e sem loja continua vindo como erro, tenha ou não a adesão do grupo já criada', async () => {
  const comAdesao = await grupoComFichaSemLoja('MensalComAdesao', { lojas: 2, versao: 2 })
  await adesaoJaCriada(comAdesao)
  const semAdesao = await grupoComFichaSemLoja('MensalSemAdesao', { lojas: 2, versao: 2 })
  const r = await gerarCobrancas(CRON)
  for (const g of [comAdesao, semAdesao]) assert.deepEqual(linhasDoGrupo(r, g.nome).map(x => x.erro), [`adesão de ${g.nome} sem loja: não foi cobrada`], g.nome)
})

test('o cron só liga a ficha de grupo que paga: grupo isento, desativado ou sem 1º acesso a deixa sem loja', async () => {
  const isento = await grupoComFichaSemLoja('LigaIsento')
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
  const inativo = await grupoComFichaSemLoja('LigaInativo')
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const semAcesso = await grupoComFichaSemLoja('LigaSemAcesso', { acesso: null })
  await gerarCobrancas(CRON)
  for (const g of [isento, inativo, semAcesso]) assert.deepEqual(await fichaDa(g.fichaId), { loja_id: null, ligada: false }, g.nome)
})

test('ficha sem loja num grupo cuja única loja está desativada: não é ligada a ela, o resultado avisa, e ao reativar a loja o cron seguinte liga e cobra', async () => {
  const g = await grupoComFichaSemLoja('SoDesativada')
  await db.execute(sql`update lojas set ativa = false where id = ${g.lojaId}`)
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: null, ligada: false })
  assert.deepEqual(await cobrancasDo(g.grupoId), [])
  assert.deepEqual(linhasDoGrupo(r, g.nome).map(x => x.erro), ['adesão de SoDesativada sem loja: não foi cobrada'])

  await db.execute(sql`update lojas set ativa = true where id = ${g.lojaId}`)
  const depois = await gerarCobrancas(CRON)
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: g.lojaId, ligada: false })
  assert.deepEqual(await cobrancasDo(g.grupoId),
    [{ tipo: 'mensalidade', competencia: '2026-12', valor: '898.00', vencimento: '2026-12-09', tem_link: true }])
  assert.deepEqual(linhasDoGrupo(depois, g.nome), [])
})

test('ficha sem loja num grupo que já cobrou de outra loja, agora desativada: não é ligada à loja ativa, o resultado avisa e a loja ativa não ganha cobrança', async () => {
  const g = await grupoComFichaSemLoja('JaCobrou', { lojas: 2 })
  await db.execute(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento, status)
    values (${g.grupoId}, ${g.lojaId}, '2026-11', 898, '2026-11-09', 'paga')`)
  await db.execute(sql`update lojas set ativa = false where id = ${g.lojaId}`) // a única ativa passa a ser a 2ª loja, sem cobrança
  const r = await gerarCobrancas(CRON)
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: null, ligada: false })
  assert.deepEqual(await lojasDasCobrancasDo(g.grupoId), [g.lojaId], 'só a cobrança que já existia')
  assert.deepEqual(linhasDoGrupo(r, g.nome).map(x => x.erro), ['adesão de JaCobrou sem loja: não foi cobrada'])
})

test('ficha ligada à loja desativada, com outra loja ativa e sem ficha: o cron não troca a ficha de loja, nada é cobrado e o resultado avisa', async () => {
  const g = await grupoComAcesso('JaTemLoja', 1) // ficha ligada à loja do grupo
  const nova = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'JaTemLoja', 'Nova'))
  await db.execute(sql`update lojas set ativa = false where id = ${g.lojaId}`) // agora a única loja ativa é a nova
  const r = await gerarCobrancas(CRON)
  const [ficha] = await linhas(sql`select loja_id from adesoes_mova where grupo_id = ${g.grupoId}`)
  assert.equal(ficha.loja_id, g.lojaId)
  assert.notEqual(ficha.loja_id, nova)
  assert.deepEqual(await cobrancasDo(g.grupoId), [])
  assert.deepEqual(linhasDoGrupo(r, g.nome).map(x => x.erro), [`adesão de ${g.nome} ligada à loja desativada ${lojaDe(g)}: não foi cobrada`])
})

test('ficha em loja desativada que não cobraria não vira erro: grupo isento, desativado ou sem 1º acesso', async () => {
  const isento = await grupoComAcesso('DesIsento', 1)
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
  const inativo = await grupoComAcesso('DesInativo', 1)
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const semAcesso = await grupoSemAdesao('DesSemAcesso', { comAcesso: false })
  const devendo = await grupoComAcesso('DesDevendo', 1) // o mesmo caso, sem nenhuma das exceções
  for (const g of [isento, inativo, semAcesso, devendo]) await db.execute(sql`update lojas set ativa = false where id = ${g.lojaId}`)
  const r = await gerarCobrancas(CRON)
  for (const g of [isento, inativo, semAcesso]) assert.deepEqual(linhasDoGrupo(r, g.nome), [], g.nome)
  assert.equal(linhasDoGrupo(r, devendo.nome).length, 1)
})

test('Conta A x Conta B: a ficha de A não ganha a loja livre de B; a ficha de B ganha só a loja de B', async () => {
  const a = await grupoComFichaSemLoja('IsolaA', { lojas: 0 }) // grupo de A sem loja nenhuma
  const b = await grupoComFichaSemLoja('IsolaB') // outra Conta: uma loja e a ficha dela, sem loja
  const livre = await semearContaBase(db, { prefixo: P, nome: 'IsolaLivre', cnpj: cnpjDeTeste() }) // loja de outra Conta, sem ficha
  await gerarCobrancas(CRON)
  assert.deepEqual(await fichaDa(a.fichaId), { loja_id: null, ligada: false })
  assert.deepEqual(await fichaDa(b.fichaId), { loja_id: b.lojaId, ligada: false })
  assert.deepEqual(await linhas(sql`select id from adesoes_mova where loja_id = ${livre.lojaId}`), [])
})
