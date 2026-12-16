// Teste de banco: Postgres descartável. Envio do contrato de adesão no regime novo (#806): o contrato
// enviado sai com o texto novo e a versão 2 da cobrança; o que já foi enviado ou assinado guarda
// versão, texto e hash (o texto antigo vive só no snapshot); reenviar um convite antigo gera um
// contrato novo na versão 2; assinado na versão 2, o 1º acesso cria a adesão.
// Isenção da taxa na ficha (#672), pela action: com a flag, grava taxa zero; o contrato sai sem taxa, o 1º
// acesso não cria adesão nem bloqueia; a isenção de uma Conta não muda a taxa da outra.
// Ligar, trocar e desligar o grupo da ficha (#704): a ficha que a 0256 ligou à loja do grupo acompanha o grupo.
// Ligar a ficha à loja que ela cobra (#704, PR4): só o admin_geral; a loja tem de ser do grupo da ficha, loja e ativa; a ligação
// grava a loja, a data e o autor e, se o grupo já teve o 1º acesso, cria a adesão da loja, sem pedir link nem mandar e-mail; ficha
// recusada e grupo que já cobrou de uma loja que ficou sem ficha não ligam; a lista de fichas traz a loja ligada, se o grupo é isento e
// as lojas do grupo de cada ficha.
// A lista de grupos da ficha (#704): cada grupo uma vez, em ordem de nome, com os CNPJs que `cnpjs_grupo` guarda (1, 2 ou nenhum),
// sem misturar os de outra Conta; só o admin_geral lê.
// Fronteira mockada: sessão, e-mail, Mercado Pago e next/cache.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearAdesao, semearCd, semearContaBase, semearContaVazia, semearLoja, semearSegundoCnpj, semearUsuario, type Base } from '@/test/semear-conta'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'
import { emailValido } from '@/lib/email-valido'
import type { EntradaContrato } from '@/lib/adesao-contrato'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'ENV806'
let usuarioDaSessao: Record<string, unknown> = {}
let emailsEnviados = 0
let linksPedidos = 0
const revalidadas: string[] = []
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: (caminho: string) => { revalidadas.push(caminho) } } }),
  // emailValido vai junto: lerDadosContrato o usa, e a checagem é pura (só o envio é fronteira).
  mock.module('@/lib/email', { namedExports: { enviarEmail: async () => { emailsEnviados++; return { status: 'enviado', id: 'x' } }, emailValido } }),
  mock.module('@/lib/mercadopago/cliente', {
    namedExports: { criarPreferencia: async (p: { mensalidadeId: string }) => { linksPedidos++; return { id: 'pref', init_point: `https://mp.teste/${p.mensalidadeId}` } }, expirarPreferencia: async () => {} },
  }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let enviarContratoAction: typeof import('./actions')['enviarContratoAction']
let salvarDadosContratoAction: typeof import('./actions')['salvarDadosContratoAction']
let vincularGrupoAction: typeof import('./actions')['vincularGrupoAction']
let recusarAdesaoAction: typeof import('./actions')['recusarAdesaoAction']
let ligarFichaALojaAction: typeof import('./actions')['ligarFichaALojaAction']
let listarAdesoesAction: typeof import('./actions')['listarAdesoesAction']
let listarGruposAction: typeof import('./actions')['listarGruposAction']
let registrarPrimeiroAcesso: typeof import('@/lib/primeiro-acesso')['registrarPrimeiroAcesso']
let situacaoMensalidade: typeof import('@/lib/mensalidade/bloqueio')['situacaoMensalidade']
let geral: Record<string, unknown> = {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows
const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex')
const CLAUSULA_34_NOVA = '3.4. Taxa de implantação: R$ 399,00, paga no primeiro acesso do CLIENTE ao sistema.'
const CLAUSULA_34_ZERO = '<p>3.4. Não há taxa de implantação. O acesso ao sistema é liberado ao fim da implantação.</p>'
const ACESSO = new Date('2026-11-09T15:00:00Z')
// Quem cai na /mensalidade por um grupo de uma loja só (a regra do sócio): é o que estes testes leem de `bloqueado`.
const SOCIO = { papel: 'admin_socio', papelReal: 'admin_socio', lojaId: null }
const FICHA = {
  razaoSocial: 'ISENTA LTDA',
  cnpj: '11.222.333/0001-81',
  enderecoSede: 'Rua A, 100, Centro, Lavras/MG',
  email: 'contato@teste.com.br',
  responsavelCpf: '529.982.247-25',
  valorMensal: '499,00',
}

let cnpjSeq = 0
async function adesaoCompleta(nome: string): Promise<Base & { adesaoId: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: `0000000086${String(++cnpjSeq).padStart(4, '0')}` })
  const adesaoId = await semearAdesao(db, g, { lojaId: g.lojaId })
  await db.execute(sql`update adesoes_mova set status = 'dados_completos', razao_social = ${`${nome} LTDA`}, cnpj = '11222333000181',
    endereco_sede = 'Rua A, 100, Centro, Lavras/MG', responsavel_cpf = '52998224725' where id = ${adesaoId}`)
  return { ...g, adesaoId }
}
async function contratoAntigo(adesaoId: string, status: string) {
  const html = `<p>contrato antigo ${randomUUID()}</p>`
  const [c] = await linhas(sql`insert into contratos_adesao (adesao_id, token, status, html_snapshot, snapshot_hash, email_destino, expira_em, evidencias_json, assinado_em)
    values (${adesaoId}, ${randomUUID()}, ${status}, ${html}, ${sha256(html)}, 'x@teste.invalid', now() + interval '7 days',
      ${status === 'assinado' ? sql`'{"ip":"1.2.3.4"}'::jsonb` : sql`null`}, ${status === 'assinado' ? sql`now()` : sql`null`})
    returning id, html_snapshot, snapshot_hash, evidencias_json`)
  return c
}
const contratosDa = (adesaoId: string) => linhas(sql`
  select id, status, versao_cobranca, html_snapshot, snapshot_hash, evidencias_json from contratos_adesao where adesao_id = ${adesaoId} order by criado_em`)

/** Adesão com a taxa gravada e sem a ficha (razão social, CNPJ, sede, CPF). E-mail e mensalidade vêm do semeador, por SQL; a ficha entra pela action, nos testes que a usam. */
async function adesaoPendente(nome: string, taxa = '399.00', o: Parameters<typeof semearAdesao>[2] = {}): Promise<Base & { adesaoId: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  return { ...g, adesaoId: await semearAdesao(db, g, { taxa, lojaId: g.lojaId, ...o }) }
}

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ enviarContratoAction, salvarDadosContratoAction, vincularGrupoAction, recusarAdesaoAction, ligarFichaALojaAction, listarAdesoesAction, listarGruposAction } = await import('./actions'))
  ;({ registrarPrimeiroAcesso } = await import('@/lib/primeiro-acesso'))
  ;({ situacaoMensalidade } = await import('@/lib/mensalidade/bloqueio'))
  const base = await semearContaBase(db, { prefixo: P, nome: 'Admin', cnpj: '00000000869999' })
  geral = { id: await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'geral', semLoja: true }), papel: 'admin_geral' }
})

beforeEach(() => { usuarioDaSessao = geral; revalidadas.length = 0 })

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('o contrato enviado sai na versão 2, com o texto novo e o hash do próprio texto', async () => {
  const a = await adesaoCompleta('Novo')
  assert.deepEqual(await enviarContratoAction(a.adesaoId), { ok: true })
  const [c] = await contratosDa(a.adesaoId)
  assert.equal(c.versao_cobranca, 2)
  assert.ok(c.html_snapshot.includes(CLAUSULA_34_NOVA))
  assert.equal(c.snapshot_hash, sha256(c.html_snapshot))
})

test('reenviar um convite antigo: o antigo é cancelado com versão, texto e hash intactos; o novo nasce na versão 2', async () => {
  const a = await adesaoCompleta('Reenvio')
  const antigo = await contratoAntigo(a.adesaoId, 'pendente')
  assert.deepEqual(await enviarContratoAction(a.adesaoId), { ok: true })
  const [velho, novo] = await contratosDa(a.adesaoId)
  assert.deepEqual([velho.id, velho.status, velho.versao_cobranca, velho.html_snapshot, velho.snapshot_hash],
    [antigo.id, 'cancelado', 1, antigo.html_snapshot, antigo.snapshot_hash])
  assert.deepEqual([novo.status, novo.versao_cobranca], ['pendente', 2])
  assert.ok(novo.html_snapshot.includes(CLAUSULA_34_NOVA))
})

test('contrato antigo já assinado de outra adesão não muda com um envio novo; a adesão assinada recusa reenvio', async () => {
  const assinada = await adesaoCompleta('Assinada')
  const antes = await contratoAntigo(assinada.adesaoId, 'assinado')
  const outra = await adesaoCompleta('Outra')
  assert.deepEqual(await enviarContratoAction(outra.adesaoId), { ok: true })
  assert.deepEqual(await enviarContratoAction(assinada.adesaoId), { ok: false, erro: 'Esta adesão já tem contrato assinado' })
  assert.deepEqual((await contratosDa(assinada.adesaoId)).map(c => [c.id, c.status, c.versao_cobranca, c.html_snapshot, c.snapshot_hash, c.evidencias_json]),
    [[antes.id, 'assinado', 1, antes.html_snapshot, antes.snapshot_hash, antes.evidencias_json]])
})

test('contrato novo assinado: o regime lê a versão 2 e o 1º acesso do grupo cria a adesão', async () => {
  const a = await adesaoCompleta('FluxoNovo')
  await enviarContratoAction(a.adesaoId)
  await db.execute(sql`update contratos_adesao set status = 'assinado', assinado_em = now() where adesao_id = ${a.adesaoId}`)
  const { adesaoId } = await registrarPrimeiroAcesso(a.grupoId, new Date('2026-11-09T15:00:00Z'))
  assert.ok(adesaoId)
  assert.deepEqual(await linhas(sql`select tipo, valor::text, status from mensalidades where grupo_id = ${a.grupoId}`),
    [{ tipo: 'adesao', valor: '399.00', status: 'aberta' }])
})

test('quem não é admin_geral não envia contrato', async () => {
  const a = await adesaoCompleta('SoAdmin')
  usuarioDaSessao = { ...geral, papel: 'admin_socio' }
  await assert.rejects(enviarContratoAction(a.adesaoId), /Acesso restrito ao Admin Geral/)
  assert.deepEqual(await contratosDa(a.adesaoId), [])
})

test('ficha com a isenção ligada grava taxa 0.00 e deixa a adesão com dados completos', async () => {
  const a = await adesaoPendente('Isenta')
  assert.deepEqual(await salvarDadosContratoAction(a.adesaoId, { ...FICHA, taxaImplantacao: '0,00', isentarTaxa: true }),
    { ok: true, status: 'dados_completos' })
  assert.deepEqual(await linhas(sql`select status, taxa_implantacao::text as taxa from adesoes_mova where id = ${a.adesaoId}`),
    [{ status: 'dados_completos', taxa: '0.00' }])
})

test('sem a isenção, a ficha recusa taxa 0,00 e não grava nada: a taxa de 399 e a ficha vazia seguem', async () => {
  const a = await adesaoPendente('SemIsencao')
  const r = await salvarDadosContratoAction(a.adesaoId, { ...FICHA, taxaImplantacao: '0,00' })
  assert.ok(!r.ok)
  assert.match(r.erros?.taxaImplantacao ?? '', /maior que zero/)
  assert.deepEqual(await linhas(sql`select status, taxa_implantacao::text as taxa, razao_social from adesoes_mova where id = ${a.adesaoId}`),
    [{ status: 'pendente', taxa: '399.00', razao_social: null }])
})

test('só admin_geral isenta: aux_adm e admin_socio são recusados e a taxa não muda', async () => {
  const a = await adesaoPendente('SoGeral')
  for (const papel of ['aux_adm', 'admin_socio']) {
    usuarioDaSessao = { ...geral, papel }
    await assert.rejects(salvarDadosContratoAction(a.adesaoId, { ...FICHA, taxaImplantacao: '0,00', isentarTaxa: true }), /Acesso restrito ao Admin Geral/, papel)
  }
  assert.deepEqual(await linhas(sql`select taxa_implantacao::text as taxa from adesoes_mova where id = ${a.adesaoId}`), [{ taxa: '399.00' }])
})

test('taxa zero com contrato assinado: o contrato sai sem taxa, o 1º acesso não cria adesão e não bloqueia', async () => {
  const a = await adesaoPendente('SemTaxa')
  assert.deepEqual(await salvarDadosContratoAction(a.adesaoId, { ...FICHA, taxaImplantacao: '0,00', isentarTaxa: true }),
    { ok: true, status: 'dados_completos' })
  assert.deepEqual(await enviarContratoAction(a.adesaoId), { ok: true })
  const [c] = await contratosDa(a.adesaoId)
  assert.equal(c.versao_cobranca, 2)
  assert.ok(c.html_snapshot.includes(CLAUSULA_34_ZERO))
  await db.execute(sql`update contratos_adesao set status = 'assinado', assinado_em = now() where adesao_id = ${a.adesaoId}`)
  assert.deepEqual(await registrarPrimeiroAcesso(a.grupoId, ACESSO), { adesaoId: null })
  assert.deepEqual(await linhas(sql`select tipo from mensalidades where grupo_id = ${a.grupoId}`), [])
  assert.equal((await situacaoMensalidade(a.grupoId, [], SOCIO, ACESSO)).bloqueado, false)
})

test('isenção na Conta A não toca a Conta B: B mantém a taxa de 399 e, no 1º acesso, ganha a adesão aberta que bloqueia', async () => {
  const a = await adesaoPendente('IsentaA')
  const b = await adesaoPendente('CobraB', '399.00', { versao: 2, statusContrato: 'assinado' })
  assert.deepEqual(await salvarDadosContratoAction(a.adesaoId, { ...FICHA, taxaImplantacao: '0,00', isentarTaxa: true }),
    { ok: true, status: 'dados_completos' })
  assert.deepEqual(await registrarPrimeiroAcesso(a.grupoId, ACESSO), { adesaoId: null })
  assert.ok((await registrarPrimeiroAcesso(b.grupoId, ACESSO)).adesaoId)
  assert.deepEqual(await linhas(sql`select taxa_implantacao::text as taxa from adesoes_mova where id = ${b.adesaoId}`), [{ taxa: '399.00' }])
  assert.deepEqual(await linhas(sql`select grupo_id, tipo, valor::text as valor, status from mensalidades where grupo_id in (${a.grupoId}, ${b.grupoId})`),
    [{ grupo_id: b.grupoId, tipo: 'adesao', valor: '399.00', status: 'aberta' }])
  assert.equal((await situacaoMensalidade(a.grupoId, [], SOCIO, ACESSO)).bloqueado, false)
  assert.equal((await situacaoMensalidade(b.grupoId, [], SOCIO, ACESSO)).bloqueado, true)
})

test('isentarTaxa como texto "true" não isenta: taxa 0,00 é recusada como sem a flag e a ficha não muda', async () => {
  const a = await adesaoPendente('FlagTexto')
  const forjado = { ...FICHA, taxaImplantacao: '0,00', isentarTaxa: 'true' } as unknown as EntradaContrato
  const r = await salvarDadosContratoAction(a.adesaoId, forjado)
  assert.ok(!r.ok)
  assert.match(r.erros?.taxaImplantacao ?? '', /maior que zero/)
  assert.deepEqual(await linhas(sql`select status, taxa_implantacao::text as taxa, razao_social from adesoes_mova where id = ${a.adesaoId}`),
    [{ status: 'pendente', taxa: '399.00', razao_social: null }])
})

test('campos fora do formulário não são gravados: grupo, recusa e autor não mudam', async () => {
  const a = await adesaoPendente('Extras')
  const outra = await semearContaBase(db, { prefixo: P, nome: 'ExtrasOutra', cnpj: cnpjDeTeste() })
  const forjado = {
    ...FICHA, taxaImplantacao: '799,00', status: 'processada', grupoId: outra.grupoId,
    motivoRecusa: 'forjado', recusadaEm: '2026-01-01T00:00:00Z', atualizadoPor: randomUUID(),
  } as unknown as EntradaContrato
  assert.deepEqual(await salvarDadosContratoAction(a.adesaoId, forjado), { ok: true, status: 'dados_completos' })
  assert.deepEqual(await linhas(sql`select grupo_id, status, taxa_implantacao::text as taxa, motivo_recusa, recusada_em, atualizado_por from adesoes_mova where id = ${a.adesaoId}`),
    [{ grupo_id: a.grupoId, status: 'dados_completos', taxa: '799.00', motivo_recusa: null, recusada_em: null, atualizado_por: geral.id }])
})

/** Ficha com contrato assinado e a loja do grupo gravada: o estado em que o backfill da 0256 deixa as fichas de grupo com uma loja. */
async function fichaComALojaDoGrupo(nome: string): Promise<Base & { adesaoId: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  const adesaoId = await semearAdesao(db, g, { versao: 1 })
  await db.execute(sql`update adesoes_mova set loja_id = ${g.lojaId} where id = ${adesaoId}`)
  return { ...g, adesaoId }
}
const grupoELojaDa = (adesaoId: string) => linhas(sql`select grupo_id, loja_id from adesoes_mova where id = ${adesaoId}`)

test('desligar o grupo de uma ficha que tem a loja do grupo: a action devolve ok e a ficha fica sem grupo e sem loja', async () => {
  const a = await fichaComALojaDoGrupo('Desliga')
  assert.deepEqual(await vincularGrupoAction(a.adesaoId, null), { ok: true, aviso: null })
  assert.deepEqual(await grupoELojaDa(a.adesaoId), [{ grupo_id: null, loja_id: null }])
})

test('trocar o grupo de uma ficha que tem a loja do grupo: a action devolve ok; a ficha leva a loja do grupo novo, ou fica sem loja se ele tem duas pagantes', async () => {
  const a = await fichaComALojaDoGrupo('Troca')
  const umaLoja = await semearContaBase(db, { prefixo: P, nome: 'TrocaUma', cnpj: cnpjDeTeste() })
  const duasLojas = await semearContaBase(db, { prefixo: P, nome: 'TrocaDuas', cnpj: cnpjDeTeste() })
  await semearLoja(db, duasLojas.grupoId, nomeDeTeste(P, 'TrocaDuas', 'Segunda'))
  assert.deepEqual(await vincularGrupoAction(a.adesaoId, umaLoja.grupoId), { ok: true, aviso: null })
  assert.deepEqual(await grupoELojaDa(a.adesaoId), [{ grupo_id: umaLoja.grupoId, loja_id: umaLoja.lojaId }])
  assert.deepEqual(await vincularGrupoAction(a.adesaoId, duasLojas.grupoId), { ok: true, aviso: null })
  assert.deepEqual(await grupoELojaDa(a.adesaoId), [{ grupo_id: duasLojas.grupoId, loja_id: null }])
})

test('a recusa da 2ª ficha no grupo continua: o grupo já ligado a outra adesão não recebe a ficha, e ela não muda', async () => {
  const dona = await fichaComALojaDoGrupo('Dona')
  const outra = await semearAdesao(db, await semearContaBase(db, { prefixo: P, nome: 'Outra', cnpj: cnpjDeTeste() }), { versao: 1 })
  assert.deepEqual(await vincularGrupoAction(outra, dona.grupoId), { ok: false, erro: `Este grupo já está ligado à adesão de ${dona.nome}` })
  assert.deepEqual((await grupoELojaDa(outra))[0].loja_id, null)
})

// ─── Ligar a ficha à loja ────────────────────────────────────────────────────
/** Ficha de um grupo com duas lojas pagantes: a 0256 a deixa sem loja, e é o admin_geral quem a liga. */
async function fichaDoGrupoDeDuasLojas(nome: string, { primeiroAcesso, ...ficha }: Parameters<typeof semearAdesao>[2] & { primeiroAcesso?: boolean } = {}):
  Promise<Base & { adesaoId: string; segunda: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(db, g.grupoId, nomeDeTeste(P, nome, 'Segunda'))
  const adesaoId = await semearAdesao(db, g, { versao: 2, ...ficha })
  if (primeiroAcesso) await db.execute(sql`update grupos set primeiro_acesso_em = '2026-11-09T15:00:00Z' where id = ${g.grupoId}`)
  return { ...g, adesaoId, segunda }
}
const fichaDa = async (id: string) => (await linhas(sql`
  select grupo_id, loja_id, loja_ligada_em is not null as ligada, valor_mensal::text as valor, taxa_implantacao::text as taxa, status,
    atualizado_por, atualizado_em is not null as atualizada
  from adesoes_mova where id = ${id}`))[0]
// Só o que o cron do outro arquivo, que roda em paralelo e pega qualquer grupo com 1º acesso, não muda: a loja e a taxa. O dia do vencimento
// e o link da adesão (que ele cria ou preenche) se provam no espelho, em `mensalidade-por-loja.db.test.ts`.
const adesoesDoGrupo = (grupoId: string) => linhas(sql`
  select loja_id, valor::text as valor
  from mensalidades where grupo_id = ${grupoId} and tipo = 'adesao'`)
const FRASE_LOJA_NAO_ENCONTRADA = 'Loja não encontrada neste grupo'

test('admin_geral liga a ficha à loja do grupo: grava a loja, a data da ligação e o autor, e nada mais', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Liga')
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.deepEqual(await fichaDa(g.adesaoId), {
    grupo_id: g.grupoId, loja_id: g.segunda, ligada: true, valor: '499.00', taxa: '399.00', status: 'pendente', atualizado_por: geral.id, atualizada: true,
  })
  assert.deepEqual(await adesoesDoGrupo(g.grupoId), [], 'o grupo ainda não teve o 1º acesso: nada a cobrar')
  assert.deepEqual(revalidadas, ['/admin/adesoes'], 'a tela recarrega e mostra a loja ligada')
})

test('grupo que já teve o 1º acesso: a ligação cria a adesão da loja ligada, com a taxa da ficha, sem pedir link nem mandar e-mail', async () => {
  const g = await fichaDoGrupoDeDuasLojas('LigaComAcesso', { primeiroAcesso: true })
  const [emails, links] = [emailsEnviados, linksPedidos]
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.deepEqual(await adesoesDoGrupo(g.grupoId), [{ loja_id: g.segunda, valor: '399.00' }])
  assert.deepEqual([emailsEnviados, linksPedidos], [emails, links], 'o link e o e-mail saem pelo cron do dia seguinte ou pelo "Pagar" do sócio')
})

test('ligação sem adesão a cobrar: com taxa zero, contrato v1, grupo isento ou desativado, mesmo depois do 1º acesso, a ficha liga e a adesão não nasce', async () => {
  const semTaxa = await fichaDoGrupoDeDuasLojas('LigaSemTaxa', { primeiroAcesso: true, taxa: '0' })
  const v1 = await fichaDoGrupoDeDuasLojas('LigaV1', { primeiroAcesso: true, versao: 1 })
  const isento = await fichaDoGrupoDeDuasLojas('LigaIsento', { primeiroAcesso: true })
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isento.grupoId}, true)`)
  const inativo = await fichaDoGrupoDeDuasLojas('LigaInativo', { primeiroAcesso: true })
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const devendo = await fichaDoGrupoDeDuasLojas('LigaDevendo', { primeiroAcesso: true }) // o mesmo caso, sem nenhuma das exceções
  for (const g of [semTaxa, v1, isento, inativo, devendo]) assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true }, g.nome)
  for (const g of [semTaxa, v1, isento, inativo]) {
    assert.equal((await fichaDa(g.adesaoId)).loja_id, g.segunda, g.nome)
    assert.deepEqual(await adesoesDoGrupo(g.grupoId), [], g.nome)
  }
  assert.equal((await adesoesDoGrupo(devendo.grupoId)).length, 1)
})

test('loja de outro grupo, de outra Conta, id inexistente e id que não é UUID recebem a mesma frase, e a ficha não muda', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Recusa')
  const outroGrupoDaConta = await semearContaBase(db, { prefixo: P, nome: 'RecusaOutroGrupo', cnpj: cnpjDeTeste() })
  await db.execute(sql`update grupos set conta_id = ${g.contaId} where id = ${outroGrupoDaConta.grupoId}`)
  const outraConta = await semearContaBase(db, { prefixo: P, nome: 'RecusaOutraConta', cnpj: cnpjDeTeste() })
  const recusas = await Promise.all([outroGrupoDaConta.lojaId, outraConta.lojaId, '00000000-0000-4000-8000-0000000c0704', 'nao-e-uuid']
    .map(lojaId => ligarFichaALojaAction(g.adesaoId, lojaId)))
  assert.deepEqual(recusas, Array(4).fill({ ok: false, erro: FRASE_LOJA_NAO_ENCONTRADA }))
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)
})

test('o CD do grupo e a loja desativada são recusados, cada um com a sua frase', async () => {
  const g = await fichaDoGrupoDeDuasLojas('RecusaTipo')
  const cd = await semearCd(db, g.grupoId, nomeDeTeste(P, 'RecusaTipo', 'CD'))
  await db.execute(sql`update lojas set ativa = false where id = ${g.segunda}`)
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, cd), { ok: false, erro: 'O CD não paga mensalidade' })
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: false, erro: 'Loja desativada não gera cobrança' })
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)
  assert.deepEqual(revalidadas, [], 'recusa não recarrega a tela')
})

test('ficha sem grupo e ficha inexistente são recusadas', async () => {
  const g = await fichaDoGrupoDeDuasLojas('SemGrupo')
  await db.execute(sql`update adesoes_mova set grupo_id = null, loja_id = null where id = ${g.adesaoId}`)
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: false, erro: 'Vincule a adesão a um grupo antes' })
  assert.deepEqual(await ligarFichaALojaAction('00000000-0000-4000-8000-0000000c0705', g.segunda), { ok: false, erro: 'Adesão não encontrada' })
  assert.deepEqual(await ligarFichaALojaAction('nao-e-uuid', g.segunda), { ok: false, erro: 'Adesão não encontrada' })
})

test('ficha já ligada: a mesma loja de novo não muda nada; outra loja é recusada e a ligação fica como estava', async () => {
  const g = await fichaDoGrupoDeDuasLojas('JaLigada')
  await ligarFichaALojaAction(g.adesaoId, g.segunda)
  const [antes] = await linhas(sql`select loja_ligada_em::text as quando from adesoes_mova where id = ${g.adesaoId}`)
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.lojaId), { ok: false, erro: 'Esta adesão já está ligada a outra loja' })
  assert.deepEqual(await linhas(sql`select loja_id, loja_ligada_em::text as quando from adesoes_mova where id = ${g.adesaoId}`), [{ loja_id: g.segunda, quando: antes.quando }])
})

// ─── Grupo que já cobrou de uma loja que ficou sem ficha ─────────────────────
const FRASE_COBRANCA_SEM_FICHA = 'Este grupo já tem cobrança de uma loja que ficou sem ficha. Ligar por aqui erraria a cobrança: o acerto é no banco, com o time técnico.'
/** Cobrança que o grupo já teve numa loja. Os grupos daqui ficam sem 1º acesso: o cron global do outro arquivo não os toca. */
const cobrancaDoGrupo = (grupoId: string, lojaId: string, o: { tipo: 'mensalidade' | 'adesao'; status: string }) => db.execute(sql`
  insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento, status)
  values (${grupoId}, ${lojaId}, ${o.tipo}, ${o.tipo === 'adesao' ? null : '2026-12'}, 399, '2026-12-09', ${o.status})`)

test('grupo que já pagou a 1ª mensalidade (contrato antigo), desligado da ficha e ligado de novo: ligar à mesma loja ou a outra é recusado, e a ficha segue sem loja nem data', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Religa', { versao: 1 })
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.lojaId), { ok: true })
  await cobrancaDoGrupo(g.grupoId, g.lojaId, { tipo: 'mensalidade', status: 'paga' })
  // O que o admin faz em Adesões: desliga o grupo da ficha e liga de novo. Com 2 lojas, o gatilho da 0256 deixa a ficha sem loja.
  assert.deepEqual(await vincularGrupoAction(g.adesaoId, null), { ok: true, aviso: null })
  assert.deepEqual(await vincularGrupoAction(g.adesaoId, g.grupoId), { ok: true, aviso: null })
  const solta = await fichaDa(g.adesaoId)
  assert.equal(solta.loja_id, null)
  revalidadas.length = 0
  for (const lojaId of [g.lojaId, g.segunda]) assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, lojaId), { ok: false, erro: FRASE_COBRANCA_SEM_FICHA })
  assert.deepEqual(await fichaDa(g.adesaoId), solta, 'nada mudou: sem loja, sem data de ligação e sem autor novo')
  assert.deepEqual(revalidadas, [], 'recusa não recarrega a tela')
})

test('cobrança do grupo numa loja sem ficha barra a ligação, de qualquer tipo e status, inclusive a adesão que já está na outra loja (contrato novo)', async () => {
  for (const tipo of ['mensalidade', 'adesao'] as const) {
    for (const status of ['aberta', 'paga', 'cancelada']) {
      const g = await fichaDoGrupoDeDuasLojas(`Barra-${tipo}-${status}`, { versao: 2 })
      await cobrancaDoGrupo(g.grupoId, g.lojaId, { tipo, status })
      assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: false, erro: FRASE_COBRANCA_SEM_FICHA }, `${tipo} ${status}`)
      assert.equal((await fichaDa(g.adesaoId)).loja_id, null, `${tipo} ${status}`)
      assert.deepEqual((await adesoesDoGrupo(g.grupoId)).map(a => a.loja_id), tipo === 'adesao' ? [g.lojaId] : [], `${tipo} ${status}: nada nasce na loja pedida`)
    }
  }
})

test('o pedido repetido da mesma ligação segue dando ok quando a loja ligada já tem cobrança: a loja tem ficha, então não é uma loja que ficou sem ela', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Repete')
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  await cobrancaDoGrupo(g.grupoId, g.segunda, { tipo: 'adesao', status: 'aberta' })
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.equal((await fichaDa(g.adesaoId)).loja_id, g.segunda)
})

test('ficha recusada, com o grupo ainda ligado, não liga a loja: a frase é a da regra do vínculo, e nada é gravado nem cobrado', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Recusada', { primeiroAcesso: true })
  assert.deepEqual(await recusarAdesaoAction(g.adesaoId, 'Desistiu do contrato'), { ok: true })
  const antes = await fichaDa(g.adesaoId)
  assert.equal(antes.status, 'recusada')
  revalidadas.length = 0
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: false, erro: 'Adesão recusada não define a mensalidade de um grupo' })
  assert.deepEqual(await fichaDa(g.adesaoId), antes)
  assert.deepEqual(await adesoesDoGrupo(g.grupoId), [], 'sem ficha ligada, nenhuma adesão nasce')
  assert.deepEqual(revalidadas, [], 'recusa não recarrega a tela')
})

test('ficha sem contrato assinado, de grupo ligado antes da regra, liga a loja: o contrato assinado não se exige aqui', async () => {
  const g = await fichaDoGrupoDeDuasLojas('SemContrato', { versao: undefined })
  assert.deepEqual(await contratosDa(g.adesaoId), [])
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.equal((await fichaDa(g.adesaoId)).loja_id, g.segunda)
})

test('só admin_geral liga: aux_adm, admin_socio e admin_rede são recusados e a ficha não muda', async () => {
  const g = await fichaDoGrupoDeDuasLojas('SoGeralLiga')
  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    usuarioDaSessao = { ...geral, papel }
    await assert.rejects(ligarFichaALojaAction(g.adesaoId, g.segunda), /Acesso restrito ao Admin Geral/, papel)
  }
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)
})

test('pedido forjado: campos a mais e o id da loja como objeto não gravam nada além da ligação', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Forjada')
  const outra = await semearContaBase(db, { prefixo: P, nome: 'ForjadaOutra', cnpj: cnpjDeTeste() })
  const forjada = ligarFichaALojaAction as unknown as (...args: unknown[]) => ReturnType<typeof ligarFichaALojaAction>
  assert.deepEqual(await forjada(g.adesaoId, { id: g.segunda, grupoId: outra.grupoId }), { ok: false, erro: FRASE_LOJA_NAO_ENCONTRADA })
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)

  assert.deepEqual(await forjada(g.adesaoId, g.segunda, { grupoId: outra.grupoId, valorMensal: '1.00', taxaImplantacao: '0.00', status: 'processada', lojaId: outra.lojaId }), { ok: true })
  assert.deepEqual(await fichaDa(g.adesaoId), {
    grupo_id: g.grupoId, loja_id: g.segunda, ligada: true, valor: '499.00', taxa: '399.00', status: 'pendente', atualizado_por: geral.id, atualizada: true,
  })
})

/** Dois pedidos chegam juntos: uma sessão à parte segura a ficha, os dois esperam na gravação (o 2º espera o 1º na fila da linha) e saem na ordem em que o banco os solta. */
const doisPedidosJuntos = async (adesaoId: string, lojas: [string, string]) => {
  const sessao = await sessaoQueSegura(url)
  try {
    await sessao.travar('select id from adesoes_mova where id = $1 for update', [adesaoId])
    const primeiro = ligarFichaALojaAction(adesaoId, lojas[0])
    const esperando = await novoEsperando(sessao, [sessao.pid])
    const segundo = ligarFichaALojaAction(adesaoId, lojas[1])
    await novoEsperando(sessao, [sessao.pid, esperando], [esperando])
    await sessao.soltar()
    return await Promise.all([primeiro, segundo])
  } finally {
    await sessao.fim()
  }
}

test('dois cliques ao mesmo tempo na mesma loja: os dois respondem ok, a ligação vale uma vez e nasce uma adesão só', async () => {
  const g = await fichaDoGrupoDeDuasLojas('CliqueDuplo', { primeiroAcesso: true })
  assert.deepEqual(await doisPedidosJuntos(g.adesaoId, [g.segunda, g.segunda]), [{ ok: true }, { ok: true }])
  assert.equal((await fichaDa(g.adesaoId)).loja_id, g.segunda)
  assert.deepEqual((await adesoesDoGrupo(g.grupoId)).map(a => a.loja_id), [g.segunda])
})

test('dois pedidos ao mesmo tempo para lojas diferentes: só o primeiro liga, e o outro é recusado sem trocar a loja', async () => {
  const g = await fichaDoGrupoDeDuasLojas('CorridaLojas', { primeiroAcesso: true })
  assert.deepEqual(await doisPedidosJuntos(g.adesaoId, [g.segunda, g.lojaId]), [{ ok: true }, { ok: false, erro: 'Esta adesão já está ligada a outra loja' }])
  assert.equal((await fichaDa(g.adesaoId)).loja_id, g.segunda)
  assert.deepEqual((await adesoesDoGrupo(g.grupoId)).map(a => a.loja_id), [g.segunda])
})

test('a lista de fichas diz se o grupo é isento: só a linha da configuração com isento ligado conta, e cada ficha vem uma vez', async () => {
  const isenta = await fichaDoGrupoDeDuasLojas('ListaIsenta')
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${isenta.grupoId}, true)`)
  const configNaoIsenta = await fichaDoGrupoDeDuasLojas('ListaConfigNaoIsenta')
  await db.execute(sql`insert into mensalidade_config (grupo_id, isento) values (${configNaoIsenta.grupoId}, false)`)
  const semConfig = await fichaDoGrupoDeDuasLojas('ListaSemConfig')
  const semGrupo = await fichaDoGrupoDeDuasLojas('ListaIsentaSemGrupo')
  await db.execute(sql`update adesoes_mova set grupo_id = null, loja_id = null where id = ${semGrupo.adesaoId}`)
  const lista = await listarAdesoesAction()
  const isento = (id: string) => lista.filter(a => a.id === id).map(a => a.isento)
  assert.deepEqual([isenta, configNaoIsenta, semConfig, semGrupo].map(g => isento(g.adesaoId)), [[true], [false], [false], [false]])
})

test('a lista de fichas traz a loja ligada, a versão do contrato e, de cada ficha, só as lojas do grupo dela com quem paga e a ficha de cada uma', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Lista')
  const cd = await semearCd(db, g.grupoId, nomeDeTeste(P, 'Lista', 'CD'))
  const fechada = await semearLoja(db, g.grupoId, nomeDeTeste(P, 'Lista', 'Fechada'))
  await db.execute(sql`update lojas set ativa = false where id = ${fechada}`)
  await ligarFichaALojaAction(g.adesaoId, g.segunda)
  const outra = await fichaDoGrupoDeDuasLojas('ListaOutra') // outra Conta: as lojas dela não entram na ficha de cima
  const semGrupo = await fichaDoGrupoDeDuasLojas('ListaSemGrupo')
  await db.execute(sql`update adesoes_mova set grupo_id = null, loja_id = null where id = ${semGrupo.adesaoId}`)

  const lista = await listarAdesoesAction()
  const ficha = lista.find(a => a.id === g.adesaoId)!
  assert.equal(ficha.lojaId, g.segunda)
  assert.ok(ficha.lojaLigadaEm instanceof Date)
  assert.equal(ficha.contrato?.versaoCobranca, 2)
  const loja = (id: string, rotulo: string, paga: boolean, adesaoId: string | null) => ({ id, nome: nomeDeTeste(P, 'Lista', rotulo), paga, adesaoId })
  assert.deepEqual(ficha.lojas, [
    loja(cd, 'CD', false, null), loja(fechada, 'Fechada', false, null), loja(g.lojaId, 'Loja', true, null), loja(g.segunda, 'Segunda', true, g.adesaoId),
  ])
  assert.deepEqual(lista.find(a => a.id === outra.adesaoId)!.lojas.map(l => l.id).sort(), [outra.lojaId, outra.segunda].sort())
  assert.deepEqual(lista.find(a => a.id === semGrupo.adesaoId)!.lojas, [])
  assert.equal(lista.find(a => a.id === semGrupo.adesaoId)!.lojaId, null)

  usuarioDaSessao = { ...geral, papel: 'aux_adm' }
  await assert.rejects(listarAdesoesAction(), /Acesso restrito ao Admin Geral/)
})

/** Grupo sem nenhum CNPJ: o gatilho da 0253 não cria linha em `cnpjs_grupo` quando `grupos.cnpj` é nulo. */
const grupoSemCnpj = async (nome: string) => {
  const contaId = await semearContaVazia(db, { prefixo: P, nome })
  const [g] = await linhas(sql`insert into grupos (nome, conta_id) values (${nomeDeTeste(P, nome)}, ${contaId}) returning id`)
  return { contaId, grupoId: g.id as string, nome: nomeDeTeste(P, nome) }
}
/** O mesmo grupo na lista de grupos da ficha: o que a tela recebe de cada um. */
const opcaoDoGrupo = async (grupoId: string) => (await listarGruposAction()).filter(g => g.id === grupoId)
/** Os CNPJs que o banco guarda do grupo, na ordem do número (a da lista). */
const cnpjsGravados = async (grupoId: string) => (await linhas(sql`select cnpj from cnpjs_grupo where grupo_id = ${grupoId} order by cnpj`)).map(r => r.cnpj as string)

test('a lista de grupos da ficha traz, de cada grupo, os CNPJs de cnpjs_grupo: 1, 2 ou nenhum, cada grupo uma vez', async () => {
  const um = await semearContaBase(db, { prefixo: P, nome: 'GrupoUm', cnpj: cnpjDeTeste() })
  const dois = await semearContaBase(db, { prefixo: P, nome: 'GrupoDois', cnpj: cnpjDeTeste() })
  await semearSegundoCnpj(db, dois.grupoId)
  const nenhum = await grupoSemCnpj('GrupoNenhum')

  const [doUm, doDois] = [await cnpjsGravados(um.grupoId), await cnpjsGravados(dois.grupoId)]
  assert.deepEqual([doUm.length, doDois.length], [1, 2])
  assert.deepEqual(await opcaoDoGrupo(um.grupoId), [{ id: um.grupoId, nome: nomeDeTeste(P, 'GrupoUm'), ativo: true, cnpjs: doUm }])
  assert.deepEqual(await opcaoDoGrupo(dois.grupoId), [{ id: dois.grupoId, nome: nomeDeTeste(P, 'GrupoDois'), ativo: true, cnpjs: doDois }])
  assert.deepEqual(await opcaoDoGrupo(nenhum.grupoId), [{ id: nenhum.grupoId, nome: nenhum.nome, ativo: true, cnpjs: [] }])
})

test('a lista de grupos da ficha segue a ordem do nome, também com grupo sem CNPJ e com grupo de 2 CNPJs', async () => {
  // Criados do último nome ao primeiro, para a ordem do nome não coincidir com a de inserção.
  const zeta = await grupoSemCnpj('OrdemZeta')
  const meio = await semearContaBase(db, { prefixo: P, nome: 'OrdemMeio', cnpj: cnpjDeTeste() })
  await semearSegundoCnpj(db, meio.grupoId)
  const alfa = await semearContaBase(db, { prefixo: P, nome: 'OrdemAlfa', cnpj: cnpjDeTeste() })
  const nossos = [alfa.grupoId, meio.grupoId, zeta.grupoId]
  const lista = (await listarGruposAction()).map(g => g.id)
  assert.deepEqual(lista.filter(id => nossos.includes(id)), nossos)
  assert.equal(new Set(lista).size, lista.length)
})

test('a lista de grupos da ficha não leva os CNPJs de um grupo para outro, nem de outra Conta', async () => {
  const a = await semearContaBase(db, { prefixo: P, nome: 'IsolaA', cnpj: cnpjDeTeste() })
  await semearSegundoCnpj(db, a.grupoId)
  const b = await semearContaBase(db, { prefixo: P, nome: 'IsolaB', cnpj: cnpjDeTeste() })
  const semCnpj = await grupoSemCnpj('IsolaC')
  const [gravadosA, gravadosB] = [await cnpjsGravados(a.grupoId), await cnpjsGravados(b.grupoId)]
  assert.deepEqual([gravadosA.length, gravadosB.length], [2, 1])
  assert.deepEqual(gravadosA.filter(c => gravadosB.includes(c)), [])
  const cnpjsDe = async (grupoId: string) => (await opcaoDoGrupo(grupoId)).map(o => o.cnpjs)
  assert.deepEqual(await cnpjsDe(a.grupoId), [gravadosA])
  assert.deepEqual(await cnpjsDe(b.grupoId), [gravadosB])
  assert.deepEqual(await cnpjsDe(semCnpj.grupoId), [[]])
})

test('a lista de grupos da ficha mostra o CNPJ de cnpjs_grupo, não o de grupos.cnpj, quando os dois diferem', async () => {
  const g = await semearContaBase(db, { prefixo: P, nome: 'Diverge', cnpj: cnpjDeTeste() })
  const novo = cnpjDeTeste()
  // O gatilho da 0227 espelha grupos -> cnpjs_grupo, nunca o contrário: dá para divergir pelo lado de cnpjs_grupo.
  await db.execute(sql`update cnpjs_grupo set cnpj = ${novo} where grupo_id = ${g.grupoId}`)
  const [grupo] = await linhas(sql`select cnpj from grupos where id = ${g.grupoId}`)
  assert.notEqual(grupo.cnpj, novo)
  assert.deepEqual((await opcaoDoGrupo(g.grupoId)).map(o => o.cnpjs), [[novo]])
})

test('a lista de grupos da ficha leva o estado ativo de cada grupo', async () => {
  const g = await semearContaBase(db, { prefixo: P, nome: 'Inativo', cnpj: cnpjDeTeste() })
  await db.execute(sql`update grupos set ativo = false where id = ${g.grupoId}`)
  assert.deepEqual((await opcaoDoGrupo(g.grupoId)).map(o => o.ativo), [false])
})

test('só o admin_geral lê a lista de grupos da ficha: aux_adm, admin_socio e admin_rede são recusados', async () => {
  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    usuarioDaSessao = { ...geral, papel }
    await assert.rejects(listarGruposAction(), /Acesso restrito ao Admin Geral/, papel)
  }
})
