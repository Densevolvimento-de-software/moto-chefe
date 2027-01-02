// Teste de banco: Postgres descartável. "Pagar" da /mensalidade (#773): o sócio só pede link da
// mensalidade de um grupo que a tela lista para ele. Mensalidade de outra Conta, id inexistente, id
// que nem é UUID e mensalidade já paga recebem a mesma frase, sem chamar o Mercado Pago.
// Fronteira de fora mockada: sessão, cookie do grupo ativo e Mercado Pago.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { nomeDeTeste, semearContaBase, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// Endereço fixo para a volta do Mercado Pago, sem depender do .env de quem roda.
delete process.env.VERCEL_ENV
process.env.NEXT_PUBLIC_APP_URL = 'https://app.teste'

const P = 'MEN773'
let usuarioDaSessao: Record<string, unknown> = {}
let preferenciasCriadas: string[] = []
let titulosCriados: string[] = []
let pedidos: { valor: number; dia: string }[] = []
let retornos: string[] = []
let linksEncerrados: string[] = []
let grupoDoCookie: string | undefined
let emailsEnviados: { para: string; assunto: string }[] = []
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && grupoDoCookie ? { value: grupoDoCookie } : undefined) }) } }),
  mock.module('@/lib/mercadopago/cliente', {
    namedExports: {
      criarPreferencia: async (p: { mensalidadeId: string; titulo: string; valor: number; dia: string; urlRetorno: string }) => {
        pedidos = [...pedidos, { valor: p.valor, dia: p.dia }]
        retornos = [...retornos, p.urlRetorno]
        preferenciasCriadas = [...preferenciasCriadas, p.mensalidadeId]
        titulosCriados = [...titulosCriados, p.titulo]
        return { id: `pref-${P}`, init_point: `https://mp.teste/${P}` }
      },
      expirarPreferencia: async (id: string) => { linksEncerrados = [...linksEncerrados, id] },
    },
  }),
  mock.module('@/lib/email', {
    namedExports: {
      enviarEmail: async (e: { para: string; assunto: string }) => {
        emailsEnviados = [...emailsEnviados, { para: e.para, assunto: e.assunto }]
        return { status: 'enviado', id: 'x' }
      },
    },
  }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let linkPagamentoAction: typeof import('@/app/mensalidade/actions')['linkPagamentoAction']
let MENSALIDADE_NAO_ENCONTRADA: string
let LINK_INDISPONIVEL: string
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']
let socioA: Record<string, unknown> = {}
const semente = { a: null as Base | null, b: null as Base | null, mensalidadeA: '', mensalidadeB: '' }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

const abrirMensalidade = async (grupoId: string) => (await linhas(sql`insert into mensalidades (grupo_id, competencia, valor, vencimento)
  values (${grupoId}, '2099-01', 499, '2099-01-10') returning id`))[0].id as string

const gravadoNa = async (id: string) => (await linhas(sql`
  select link_pagamento, mp_preference_id, acrescimo::text from mensalidades where id = ${id}`))[0]

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ linkPagamentoAction } = await import('@/app/mensalidade/actions'))
  ;({ MENSALIDADE_NAO_ENCONTRADA, LINK_INDISPONIVEL } = await import('@/lib/mensalidade/regras'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
  const a = await semearContaBase(db, { prefixo: P, nome: 'A', cnpj: '00000000077301' })
  const b = await semearContaBase(db, { prefixo: P, nome: 'B', cnpj: '00000000077302' })
  const socioId = await semearUsuario(db, a, { papel: 'admin_socio', rotulo: 'socio', semLoja: true, comGrupo: true })
  Object.assign(semente, { a, b, mensalidadeA: await abrirMensalidade(a.grupoId), mensalidadeB: await abrirMensalidade(b.grupoId) })
  socioA = {
    id: socioId, email: `socio-${P}@teste`, papel: 'admin_socio', lojaId: null,
    gruposAcesso: [a.grupoId], contaId: a.contaId, gruposLiberados: [],
  }
})

beforeEach(() => { preferenciasCriadas = []; titulosCriados = []; pedidos = []; retornos = []; linksEncerrados = []; emailsEnviados = []; usuarioDaSessao = socioA; grupoDoCookie = undefined })

after(async () => {
  const grupoIds = [semente.a?.grupoId, semente.b?.grupoId].filter((id): id is string => !!id)
  const contaIds = [semente.a?.contaId, semente.b?.contaId].filter((id): id is string => !!id)
  for (const g of grupoIds) {
    await db.execute(sql`delete from mensalidades where grupo_id = ${g}`)
    await db.execute(sql`delete from adesoes_mova where grupo_id = ${g}`)
    await db.execute(sql`delete from lojas where grupo_id = ${g}`)
  }
  await db.execute(sql`delete from usuarios where email like ${'%-' + P.toLowerCase() + '-%'}`)
  for (const g of grupoIds) await db.execute(sql`delete from grupos where id = ${g}`)
  for (const c of contaIds) await db.execute(sql`delete from contas where id = ${c}`)
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('sócio da Conta A pedindo o link da mensalidade da Conta B recebe a frase de não encontrada e nada é gravado', async () => {
  assert.deepEqual(await linkPagamentoAction(semente.mensalidadeB), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  assert.deepEqual(preferenciasCriadas, [])
  assert.deepEqual(await gravadoNa(semente.mensalidadeB), { link_pagamento: null, mp_preference_id: null, acrescimo: '0.00' })
})

test('id inexistente recebe a mesma resposta da mensalidade de outra Conta', async () => {
  assert.deepEqual(await linkPagamentoAction('00000000-0000-4000-8000-0000000c0773'), await linkPagamentoAction(semente.mensalidadeB))
  assert.deepEqual(preferenciasCriadas, [])
})

test('id que não é UUID recebe a mesma frase, sem erro do banco', async () => {
  assert.deepEqual(await linkPagamentoAction('nao-e-uuid'), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  assert.deepEqual(preferenciasCriadas, [])
})

test('sócio da Conta A paga a própria mensalidade: recebe o link, com volta para /mensalidade, e ele fica gravado', async () => {
  assert.deepEqual(await linkPagamentoAction(semente.mensalidadeA), { ok: true, url: `https://mp.teste/${P}` })
  assert.deepEqual(preferenciasCriadas, [semente.mensalidadeA])
  assert.deepEqual(retornos, ['https://app.teste/mensalidade'])
  assert.deepEqual(await gravadoNa(semente.mensalidadeA), { link_pagamento: `https://mp.teste/${P}`, mp_preference_id: `pref-${P}`, acrescimo: '0.00' })
})

test('admin_rede da Conta A fora da persona não paga a mensalidade do grupo liberado da Conta B', async () => {
  const { a, b } = semente
  assert.ok(a && b)
  usuarioDaSessao = usuarioDaRede(
    { ...socioA, papel: 'admin_rede', lojaId: null, gruposAcesso: [a.grupoId], gruposAprovacao: [], contaId: a.contaId },
    [{ grupoId: b.grupoId, contaId: b.contaId }],
    null,
  )
  assert.deepEqual(await linkPagamentoAction(semente.mensalidadeB), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  assert.deepEqual(preferenciasCriadas, [])
})

test('admin_geral com a Conta A ativa não paga a mensalidade da Conta B; a do grupo ativo sim', async () => {
  const { a } = semente
  assert.ok(a)
  usuarioDaSessao = { ...socioA, papel: 'admin_geral', gruposAcesso: [] }
  grupoDoCookie = a.grupoId
  assert.deepEqual(await linkPagamentoAction(semente.mensalidadeB), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  assert.deepEqual(preferenciasCriadas, [])
  assert.equal((await linkPagamentoAction(semente.mensalidadeA)).ok, true)
})

test('erro do banco ao ler os grupos não vira "não encontrada": responde que o link não saiu agora', async () => {
  // loja_id que não é UUID faz o Postgres recusar a leitura do grupo da própria loja.
  usuarioDaSessao = { ...socioA, lojaId: 'nao-e-uuid' }
  assert.deepEqual(await linkPagamentoAction(semente.mensalidadeA), { ok: false, erro: LINK_INDISPONIVEL })
  assert.deepEqual(preferenciasCriadas, [])
})

test('admin_rede na persona do grupo liberado da Conta B paga a mensalidade de B', async () => {
  const { a, b } = semente
  assert.ok(a && b)
  usuarioDaSessao = usuarioDaRede(
    { ...socioA, papel: 'admin_rede', lojaId: null, gruposAcesso: [a.grupoId], gruposAprovacao: [], contaId: a.contaId },
    [{ grupoId: b.grupoId, contaId: b.contaId }],
    b.grupoId,
  )
  assert.deepEqual(await linkPagamentoAction(semente.mensalidadeB), { ok: true, url: `https://mp.teste/${P}` })
  assert.deepEqual(preferenciasCriadas, [semente.mensalidadeB])
})

test('mensalidade já paga da própria Conta recebe a mesma frase e não ganha link novo', async () => {
  const { a } = semente
  assert.ok(a)
  const [paga] = await linhas(sql`insert into mensalidades (grupo_id, competencia, valor, vencimento, status, pago_em)
    values (${a.grupoId}, '2098-12', 499, '2098-12-10', 'paga', now()) returning id`)
  assert.deepEqual(await linkPagamentoAction(paga.id), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  assert.deepEqual(preferenciasCriadas, [])
  assert.equal((await gravadoNa(paga.id)).link_pagamento, null)
})

test('adesão da Conta B: o sócio da Conta A recebe a mesma frase; a da própria Conta, sem link, ganha o link sem multa', async () => {
  const { a, b } = semente
  assert.ok(a && b)
  const abrirAdesao = async (grupoId: string) => (await linhas(sql`insert into mensalidades (grupo_id, tipo, competencia, valor, vencimento)
    values (${grupoId}, 'adesao', null, 399, '2020-01-10') returning id`))[0].id as string
  const adesaoA = await abrirAdesao(a.grupoId)
  const adesaoB = await abrirAdesao(b.grupoId)
  assert.deepEqual(await linkPagamentoAction(adesaoB), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  assert.deepEqual(preferenciasCriadas, [])
  assert.equal((await linkPagamentoAction(adesaoA)).ok, true)
  assert.deepEqual(await gravadoNa(adesaoA), { link_pagamento: `https://mp.teste/${P}`, mp_preference_id: `pref-${P}`, acrescimo: '0.00' })
})

test('"Pagar" da adesão que ainda não tinha link manda o e-mail de adesão uma vez; a mensalidade, não', async () => {
  const { a } = semente
  assert.ok(a)
  await db.execute(sql`insert into adesoes_mova (loja, responsavel, celular, cnpj_arquivo_path, store_login, usuarios, grupo_id, loja_id, taxa_implantacao, valor_mensal, email)
    values ('Loja', 'Resp', '35999999999', 'x', 'login', '[]'::jsonb, ${a.grupoId}, ${a.lojaId}, 399, 499, ${`adesao-${P.toLowerCase()}@teste.invalid`})
    on conflict do nothing`)
  await db.execute(sql`delete from mensalidades where grupo_id = ${a.grupoId} and tipo = 'adesao'`)
  const [adesao] = await linhas(sql`insert into mensalidades (grupo_id, tipo, competencia, valor, vencimento)
    values (${a.grupoId}, 'adesao', null, 399, '2026-11-09') returning id`)
  assert.equal((await linkPagamentoAction(adesao.id)).ok, true)
  assert.equal((await linkPagamentoAction(adesao.id)).ok, true)
  assert.deepEqual(emailsEnviados, [{ para: `adesao-${P.toLowerCase()}@teste.invalid`, assunto: 'Adesão ao MOVA: R$ 399,00' }])
  emailsEnviados = []
  const [mensalidade] = await linhas(sql`insert into mensalidades (grupo_id, competencia, valor, vencimento)
    values (${a.grupoId}, '2097-05', 499, '2097-05-10') returning id`)
  assert.equal((await linkPagamentoAction(mensalidade.id)).ok, true)
  assert.deepEqual(emailsEnviados, [])
})

test('grupo de duas lojas da Conta A, com uma cobrança por loja: o sócio da Conta B não paga nenhuma; o da A paga a da 2ª loja, e o título do link cita a loja', async () => {
  const { a, b } = semente
  assert.ok(a && b)
  const segunda = await semearLoja(db, a.grupoId, nomeDeTeste(P, 'A', 'Segunda'))
  // A mesma competência que a da `mensalidadeA`: a cobrança é única por loja e competência, não por grupo.
  const [daSegunda] = await linhas(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento)
    values (${a.grupoId}, ${segunda}, '2099-01', 499, '2099-01-10') returning id`)
  usuarioDaSessao = { ...socioA, gruposAcesso: [b.grupoId], contaId: b.contaId }
  for (const id of [daSegunda.id, semente.mensalidadeA]) {
    assert.deepEqual(await linkPagamentoAction(id), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
  }
  assert.deepEqual(preferenciasCriadas, [])
  assert.deepEqual(await gravadoNa(daSegunda.id), { link_pagamento: null, mp_preference_id: null, acrescimo: '0.00' })

  usuarioDaSessao = socioA
  assert.deepEqual(await linkPagamentoAction(daSegunda.id), { ok: true, url: `https://mp.teste/${P}` })
  assert.deepEqual(preferenciasCriadas, [daSegunda.id])
  assert.deepEqual(titulosCriados, [`Mensalidade MOVA 2099-01 — ${nomeDeTeste(P, 'A', 'Segunda')}`])
})

test('acréscimo gravado que volta a zero no prazo sem multa: o "Pagar" refaz o link no valor base e encerra o antigo', async t => {
  // Segunda 28/12/2026, o prazo de quem venceu no Natal; o link gravado tinha 3 dias de encargos.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-28T15:00:00Z') })
  const { a } = semente
  assert.ok(a)
  const [m] = await linhas(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento, acrescimo, link_pagamento, mp_preference_id)
    values (${a.grupoId}, ${a.lojaId}, '2096-12', 399, '2026-12-25', 8.38, 'https://mp.teste/antigo', 'pref-antigo') returning id`)
  assert.deepEqual(await linkPagamentoAction(m.id), { ok: true, url: `https://mp.teste/${P}` })
  assert.deepEqual(pedidos, [{ valor: 399, dia: '2026-12-28' }])
  assert.deepEqual(await gravadoNa(m.id), { link_pagamento: `https://mp.teste/${P}`, mp_preference_id: `pref-${P}`, acrescimo: '0.00' })
  assert.deepEqual(linksEncerrados, ['pref-antigo'])
})

test('link já gravado com o valor do dia é devolvido como está, sem pedir outro ao Mercado Pago', async () => {
  const { a } = semente
  assert.ok(a)
  const [m] = await linhas(sql`insert into mensalidades (grupo_id, loja_id, competencia, valor, vencimento, link_pagamento, mp_preference_id)
    values (${a.grupoId}, ${a.lojaId}, '2095-12', 399, '2095-12-10', 'https://mp.teste/antigo', 'pref-antigo') returning id`)
  assert.deepEqual(await linkPagamentoAction(m.id), { ok: true, url: 'https://mp.teste/antigo' })
  assert.deepEqual([preferenciasCriadas, linksEncerrados], [[], []])
  assert.deepEqual(await gravadoNa(m.id), { link_pagamento: 'https://mp.teste/antigo', mp_preference_id: 'pref-antigo', acrescimo: '0.00' })
})
