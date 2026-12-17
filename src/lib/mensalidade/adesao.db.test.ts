// Teste de banco: Postgres descartável. Cobrança da adesão no 1º acesso (#803): só o grupo com
// contrato assinado na versão 2 ganha a cobrança, uma só, no valor da taxa da ficha; ela bloqueia
// o grupo na hora e a baixa libera. Regime antigo, taxa zero/vazia e grupo isento não cobram. A adesão é da loja
// que a ficha cobra (#704): a ficha vinculada a um grupo que ainda não tinha loja ganha a loja única dele no 1º acesso (a regra da 0256,
// `loja_unica_do_grupo`) e só então a adesão nasce; sem loja única (duas pagantes) a ficha fica sem loja e sem adesão; e a adesão
// que falha não desfaz a data do 1º acesso.
// Fronteira mockada: cookie do grupo ativo (next/headers), sessão, Mercado Pago e e-mail; o resto é banco.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearAdesao, semearContaBase, semearContaVazia, semearGrupo, semearGrupoSemLoja, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'ADE803'
let grupoDoCookie: string | undefined
let usuarioDaSessao: Record<string, unknown> = {}
const mocks = [
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && grupoDoCookie ? { value: grupoDoCookie } : undefined) }) } }),
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('@/lib/mercadopago/cliente', {
    namedExports: {
      criarPreferencia: async (p: { mensalidadeId: string }) => ({ id: `pref-${p.mensalidadeId}`, init_point: `https://mp.teste/${p.mensalidadeId}` }),
      expirarPreferencia: async () => {},
    },
  }),
  mock.module('@/lib/email', { namedExports: { enviarEmail: async () => ({ status: 'enviado', id: 'x' }) } }),
]
type Db = typeof import('@/lib/db')
let db: Db['db']
let registrarPrimeiroAcesso: typeof import('@/lib/primeiro-acesso')['registrarPrimeiroAcesso']
let situacaoMensalidade: typeof import('@/lib/mensalidade/bloqueio')['situacaoMensalidade']
let aplicarBaixa: typeof import('@/lib/mensalidade/baixa')['aplicarBaixa']

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

// 09/11/2026 às 22h em Brasília: já é dia 10 no UTC.
const ACESSO = new Date('2026-11-10T01:00:00Z')
// Quem cai na /mensalidade por um grupo de uma loja só (a regra do sócio, `deveCairNaTela`): é o que estes testes leem de `bloqueado`.
const SOCIO = { papel: 'admin_socio', papelReal: 'admin_socio', lojaId: null }

let cnpjSeq = 0
async function grupoComAdesao(
  nome: string, o: { versao?: 1 | 2; status?: string; taxa?: string | null; isento?: boolean; taxaConfig?: string; contaId?: string; semLoja?: boolean } = {},
): Promise<Base> {
  const cnpj = `0000000080${String(++cnpjSeq).padStart(4, '0')}`
  const g = o.contaId
    ? { prefixo: P, nome, contaId: o.contaId, ...(await semearGrupo(db, o.contaId, { prefixo: P, nome, cnpj })) }
    : await semearContaBase(db, { prefixo: P, nome, cnpj })
  const [a] = await linhas(sql`insert into adesoes_mova (loja, responsavel, celular, cnpj_arquivo_path, store_login, usuarios, grupo_id, loja_id, taxa_implantacao, valor_mensal, email)
    values (${g.nome}, 'Resp', '35999999999', 'x', 'login', '[]'::jsonb, ${g.grupoId}, ${o.semLoja ? null : g.lojaId}, ${o.taxa === undefined ? '399.00' : o.taxa}, 499, 'resp@teste.invalid') returning id`)
  if (o.versao) {
    await db.execute(sql`insert into contratos_adesao (adesao_id, token, status, html_snapshot, snapshot_hash, email_destino, expira_em, versao_cobranca)
      values (${a.id}, ${`${P}-${nome}-${randomUUID()}`}, ${o.status ?? 'assinado'}, '<p>c</p>', 'h', 'resp@teste.invalid', now() + interval '7 days', ${o.versao})`)
  }
  if (o.isento || o.taxaConfig) {
    await db.execute(sql`insert into mensalidade_config (grupo_id, isento, taxa_implantacao) values (${g.grupoId}, ${o.isento ?? false}, ${o.taxaConfig ?? null})`)
  }
  return g
}

const adesoesDo = (grupoId: string) => linhas(sql`
  select id, valor::text, vencimento::text, competencia, status from mensalidades where grupo_id = ${grupoId} and tipo = 'adesao'`)
const primeiroAcessoDo = async (grupoId: string) => {
  const v = (await linhas(sql`select primeiro_acesso_em from grupos where id = ${grupoId}`))[0].primeiro_acesso_em as string | null
  return v === null ? null : new Date(v)
}

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ registrarPrimeiroAcesso } = await import('@/lib/primeiro-acesso'))
  ;({ situacaoMensalidade } = await import('@/lib/mensalidade/bloqueio'))
  ;({ aplicarBaixa } = await import('@/lib/mensalidade/baixa'))
})

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('contrato assinado na versão 2: o 1º acesso grava uma adesão com a taxa da ficha, vencendo no dia de Brasília', async () => {
  const g = await grupoComAdesao('V2', { versao: 2 })
  await registrarPrimeiroAcesso(g.grupoId, ACESSO)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(({ valor, vencimento, competencia, status }) => ({ valor, vencimento, competencia, status })),
    [{ valor: '399.00', vencimento: '2026-11-09', competencia: null, status: 'aberta' }])
  assert.equal((await primeiroAcessoDo(g.grupoId))?.toISOString(), ACESSO.toISOString())
})

test('acessos repetidos e simultâneos: uma adesão só, e a data do 1º acesso não muda', async () => {
  const g = await grupoComAdesao('Simultaneo', { versao: 2 })
  await Promise.all([registrarPrimeiroAcesso(g.grupoId, ACESSO), registrarPrimeiroAcesso(g.grupoId, ACESSO)])
  await registrarPrimeiroAcesso(g.grupoId, new Date('2026-12-01T12:00:00Z'))
  assert.equal((await adesoesDo(g.grupoId)).length, 1)
  assert.equal((await primeiroAcessoDo(g.grupoId))?.toISOString(), ACESSO.toISOString())
})

const lojaDasAdesoes = async (grupoId: string) => (await linhas(sql`select loja_id from mensalidades where grupo_id = ${grupoId} and tipo = 'adesao'`)).map(l => l.loja_id as string)

test('grupo de duas lojas, com a ficha ligada a uma: o 1º acesso grava a data e a adesão dessa loja, e só dela', async () => {
  const duas = await grupoComAdesao('DuasLojas', { versao: 2 })
  await semearLoja(db, duas.grupoId, nomeDeTeste(P, 'DuasLojas', 'Segunda'))
  const { adesaoId } = await registrarPrimeiroAcesso(duas.grupoId, ACESSO)
  assert.equal(adesaoId, (await adesoesDo(duas.grupoId))[0].id)
  assert.deepEqual(await lojaDasAdesoes(duas.grupoId), [duas.lojaId])
  assert.equal((await primeiroAcessoDo(duas.grupoId))?.toISOString(), ACESSO.toISOString())
})

// Ficha vinculada a um grupo que ainda não tem nenhuma loja (o admin_geral a vincula antes de a loja existir): fica sem loja
// até o 1º acesso ou o cron ligá-la à loja única que nascer. A loja nasce quando o teste mandar (`criarLoja`).
async function grupoSemLojaComFicha(nome: string) {
  const contaId = await semearContaVazia(db, { prefixo: P, nome })
  const grupoId = await semearGrupoSemLoja(db, contaId, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  const g = { prefixo: P, nome, contaId, grupoId }
  return { ...g, fichaId: await semearAdesao(db, g, { versao: 2 }), criarLoja: () => semearLoja(db, grupoId, nomeDeTeste(P, nome, 'Loja')) }
}
const fichaDa = async (id: string) => (await linhas(sql`select loja_id, loja_ligada_em is not null as ligada from adesoes_mova where id = ${id}`))[0]

test('ficha vinculada a um grupo sem loja, que ganha a loja depois: o 1º acesso liga a ficha a ela e a adesão nasce', async () => {
  const g = await grupoSemLojaComFicha('LojaDepois')
  const lojaId = await g.criarLoja()
  const { adesaoId } = await registrarPrimeiroAcesso(g.grupoId, ACESSO)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(({ id, valor, vencimento, status }) => ({ id, valor, vencimento, status })),
    [{ id: adesaoId, valor: '399.00', vencimento: '2026-11-09', status: 'aberta' }])
  assert.deepEqual(await lojaDasAdesoes(g.grupoId), [lojaId])
  // Sem data de ligação: a cobrança conta do 1º acesso.
  assert.deepEqual(await fichaDa(g.fichaId), { loja_id: lojaId, ligada: false })
})

test('grupo de duas lojas pagantes e ficha sem loja: o 1º acesso grava a data e não liga a ficha nem cria adesão', async () => {
  const g = await grupoComAdesao('SemLoja', { versao: 2, semLoja: true })
  await semearLoja(db, g.grupoId, nomeDeTeste(P, 'SemLoja', 'Segunda'))
  assert.deepEqual(await registrarPrimeiroAcesso(g.grupoId, ACESSO), { adesaoId: null })
  assert.deepEqual(await adesoesDo(g.grupoId), [])
  assert.deepEqual((await linhas(sql`select loja_id from adesoes_mova where grupo_id = ${g.grupoId}`)), [{ loja_id: null }])
  assert.equal((await primeiroAcessoDo(g.grupoId))?.toISOString(), ACESSO.toISOString())
})

test('grupo de duas lojas, uma desativada: a ficha sem loja vai para a ativa, a mesma regra do backfill da 0256', async () => {
  const g = await grupoComAdesao('UmaAtiva', { versao: 2, semLoja: true })
  const desativada = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'UmaAtiva', 'Desativada'))
  await db.execute(sql`update lojas set ativa = false where id = ${desativada}`)
  await registrarPrimeiroAcesso(g.grupoId, ACESSO)
  assert.deepEqual(await lojaDasAdesoes(g.grupoId), [g.lojaId])
})

test('grupo cuja outra loja já tem adesão: o 1º acesso grava a data e a adesão da loja da ficha, sem erro e sem tocar a da outra', async () => {
  const g = await grupoComAdesao('OutraComAdesao', { versao: 2 })
  const outra = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'OutraComAdesao', 'Outra'))
  await db.execute(sql`insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento) values (${g.grupoId}, ${outra}, 'adesao', null, 599, '2026-11-09')`)
  const log = mock.method(console, 'error', () => {})
  let adesaoId: string | null
  try {
    ;({ adesaoId } = await registrarPrimeiroAcesso(g.grupoId, ACESSO))
  } finally {
    log.mock.restore()
  }
  assert.equal(log.mock.callCount(), 0, 'sem erro no log')
  assert.deepEqual((await linhas(sql`select id, loja_id, valor::text from mensalidades where grupo_id = ${g.grupoId} and tipo = 'adesao' order by valor`)).map(a => [a.loja_id, a.valor]),
    [[g.lojaId, '399.00'], [outra, '599.00']])
  assert.equal(adesaoId, (await linhas(sql`select id from mensalidades where loja_id = ${g.lojaId} and tipo = 'adesao'`))[0].id)
  assert.equal((await primeiroAcessoDo(g.grupoId))?.toISOString(), ACESSO.toISOString())
})

test('grupo de uma loja com a ficha ligada: grava a data e a adesão, e o 1º acesso devolve a adesão para o link', async () => {
  const uma = await grupoComAdesao('UmaLoja', { versao: 2 })
  assert.ok((await registrarPrimeiroAcesso(uma.grupoId, ACESSO)).adesaoId)
  assert.equal((await primeiroAcessoDo(uma.grupoId))?.toISOString(), ACESSO.toISOString())
  assert.deepEqual(await lojaDasAdesoes(uma.grupoId), [uma.lojaId])
})

test('falha fora da adesão (a gravação da data) segue subindo', async () => {
  await assert.rejects(registrarPrimeiroAcesso('nao-e-um-uuid', ACESSO))
})

test('a taxa da configuração de mensalidade não vale para a adesão: vale a da ficha', async () => {
  const g = await grupoComAdesao('Config', { versao: 2, taxaConfig: '999.00' })
  await registrarPrimeiroAcesso(g.grupoId, ACESSO)
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => a.valor), ['399.00'])
})

test('sem cobrança e sem bloqueio: taxa zero, taxa vazia ou grupo isento', async () => {
  for (const [nome, o] of [['Zero', { taxa: '0' }], ['Vazia', { taxa: null }], ['Isento', { isento: true }]] as const) {
    const g = await grupoComAdesao(nome, { versao: 2, ...o })
    await registrarPrimeiroAcesso(g.grupoId, ACESSO)
    assert.deepEqual(await adesoesDo(g.grupoId), [], nome)
    assert.equal((await situacaoMensalidade(g.grupoId, [], SOCIO, ACESSO)).bloqueado, false, nome)
    assert.notEqual(await primeiroAcessoDo(g.grupoId), null, nome)
  }
})

test('regime antigo: sem contrato, contrato v1 assinado ou v2 só enviado não cobram adesão', async () => {
  for (const [nome, o] of [['SemContrato', {}], ['V1', { versao: 1 }], ['V2Pendente', { versao: 2, status: 'pendente' }]] as const) {
    const g = await grupoComAdesao(nome, o)
    await registrarPrimeiroAcesso(g.grupoId, ACESSO)
    assert.deepEqual(await adesoesDo(g.grupoId), [], nome)
  }
})

test('adesão em aberto bloqueia o grupo na hora; o pagamento aprovado libera; notificação repetida não baixa de novo', async () => {
  const g = await grupoComAdesao('Bloqueio', { versao: 2 })
  await registrarPrimeiroAcesso(g.grupoId, ACESSO)
  assert.equal((await situacaoMensalidade(g.grupoId, [], SOCIO, ACESSO)).bloqueado, true)

  const { mensalidades } = await import('@/lib/db/schema')
  const { and, eq } = await import('drizzle-orm')
  const [adesao] = await db.select().from(mensalidades).where(and(eq(mensalidades.grupoId, g.grupoId), eq(mensalidades.tipo, 'adesao')))
  const pg = { id: `${P}-1`, status: 'approved', external_reference: adesao.id, transaction_amount: 399, live_mode: false }
  assert.equal((await aplicarBaixa({ ...pg, status: 'pending' }, adesao, false)).acao, 'ignorar')
  assert.equal((await aplicarBaixa({ ...pg, transaction_amount: 300 }, adesao, false)).acao, 'erro')
  assert.equal((await aplicarBaixa({ ...pg, live_mode: true }, adesao, false)).acao, 'erro')
  assert.equal((await situacaoMensalidade(g.grupoId, [], SOCIO, ACESSO)).bloqueado, true)

  assert.equal((await aplicarBaixa(pg, adesao, false)).acao, 'pagar')
  assert.equal((await aplicarBaixa(pg, adesao, false)).acao, 'ignorar')
  assert.deepEqual((await adesoesDo(g.grupoId)).map(a => a.status), ['paga'])
  assert.equal((await situacaoMensalidade(g.grupoId, [], SOCIO, ACESSO)).bloqueado, false)
})

test('sócio com dois grupos da mesma Conta: a faixa mostra a adesão em aberto do outro grupo como bloqueado', async () => {
  // O isolamento entre Contas é da leitura dos grupos do usuário, provado no "Pagar" (link-pagamento.db.test.ts).
  const matriz = await grupoComAdesao('Matriz', { versao: 2, taxa: '0' })
  const filial = await grupoComAdesao('Filial', { versao: 2, contaId: matriz.contaId })
  await registrarPrimeiroAcesso(matriz.grupoId, ACESSO)
  await registrarPrimeiroAcesso(filial.grupoId, ACESSO)
  const s = await situacaoMensalidade(matriz.grupoId, [matriz.grupoId, filial.grupoId], SOCIO, ACESSO)
  assert.deepEqual({ bloqueado: s.bloqueado, lojas: s.lojas, outros: s.outros },
    { bloqueado: false, lojas: [], outros: [{ nome: `${P} Filial`, bloqueado: true }] })
})

test('admin_rede na persona do grupo liberado B cria a adesão de B, continua com B e paga; fora da persona não mexe nem acha a adesão', async () => {
  // Decisão do Luis (09/11/2026, opção B): a persona conta como 1º acesso, e a adesão em aberto não tira
  // B das liberações vivas: o admin_rede cai na /mensalidade de B e pode pagar (como na #773).
  const { gruposLiberadosVivos, usuarioDaRede } = await import('@/lib/grupos-liberados')
  const { grupoAtivoDaRequisicao } = await import('@/lib/grupo')
  const { registrarSePrimeiroAcesso } = await import('@/lib/primeiro-acesso')
  const { linkPagamentoAction } = await import('@/app/mensalidade/actions')
  const { MENSALIDADE_NAO_ENCONTRADA } = await import('@/lib/mensalidade/regras')
  const a = await grupoComAdesao('RedeA', { taxa: '0' })
  const b = await grupoComAdesao('RedeB', { versao: 2 })
  const id = await semearUsuario(db, a, { papel: 'admin_rede', rotulo: 'rede', semLoja: true, comGrupo: true, comConta: true })
  await db.execute(sql`insert into grupos_liberados (usuario_id, grupo_id, liberado_por) values (${id}, ${b.grupoId}, ${id})`)
  const base = { id, email: 'rede@teste.invalid', papel: 'admin_rede', lojaId: null, gruposAcesso: [a.grupoId], gruposAprovacao: [], contaId: a.contaId }
  // Como em auth.ts: liberações vivas do banco e a persona é o grupo do cookie.
  const entrar = async (grupoNoCookie: string) => {
    grupoDoCookie = grupoNoCookie
    usuarioDaSessao = usuarioDaRede(base, await gruposLiberadosVivos(id, ACESSO), grupoNoCookie)
    const u = usuarioDaSessao as ReturnType<typeof usuarioDaRede<typeof base>>
    const grupo = await grupoAtivoDaRequisicao(u)
    await registrarSePrimeiroAcesso(u.papel, grupo, ACESSO)
    return grupo
  }

  assert.equal((await entrar(a.grupoId)).id, a.grupoId)
  assert.equal(await primeiroAcessoDo(b.grupoId), null)
  assert.deepEqual(await adesoesDo(b.grupoId), [])

  assert.equal((await entrar(b.grupoId)).id, b.grupoId)
  const [adesao] = await adesoesDo(b.grupoId)
  assert.equal(adesao.valor, '399.00')
  assert.equal((await primeiroAcessoDo(b.grupoId))?.toISOString(), ACESSO.toISOString())

  // Próxima página: B continua liberado, a persona continua em B e o Pagar acha a adesão.
  assert.deepEqual((await gruposLiberadosVivos(id, ACESSO)).map(l => l.grupoId), [b.grupoId])
  assert.equal((await entrar(b.grupoId)).id, b.grupoId)
  assert.equal((await situacaoMensalidade(b.grupoId, [], SOCIO, ACESSO)).bloqueado, true)
  assert.deepEqual(await linkPagamentoAction(adesao.id), { ok: true, url: `https://mp.teste/${adesao.id}` })

  // Fora da persona: a mesma adesão não é achada.
  await entrar(a.grupoId)
  assert.deepEqual(await linkPagamentoAction(adesao.id), { ok: false, erro: MENSALIDADE_NAO_ENCONTRADA })
})
