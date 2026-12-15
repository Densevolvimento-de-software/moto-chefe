// Teste de banco: Postgres descartável. Envio do contrato de adesão no regime novo (#806): o contrato
// enviado sai com o texto novo e a versão 2 da cobrança; o que já foi enviado ou assinado guarda
// versão, texto e hash (o texto antigo vive só no snapshot); reenviar um convite antigo gera um
// contrato novo na versão 2; assinado na versão 2, o 1º acesso cria a adesão.
// Isenção da taxa na ficha (#672), pela action: com a flag, grava taxa zero; o contrato sai sem taxa, o 1º
// acesso não cria adesão nem bloqueia; a isenção de uma Conta não muda a taxa da outra.
// Ligar, trocar e desligar o grupo da ficha (#704): a ficha que a 0256 ligou à loja do grupo acompanha o grupo.
// Ligar a ficha à loja que ela cobra (#704): só o admin_geral; a loja tem de ser do grupo da ficha, loja e ativa; a ligação
// grava a loja, a data e o autor e, se o grupo já teve o 1º acesso, cria a adesão da loja.
// Fronteira mockada: sessão, e-mail e next/cache.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, nomeDeTeste, semearAdesao, semearContaBase, semearLoja, semearUsuario, type Base } from '@/test/semear-conta'
import { emailValido } from '@/lib/email-valido'
import { hojeBrt } from '@/lib/data-venda'
import type { EntradaContrato } from '@/lib/adesao-contrato'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'ENV806'
let usuarioDaSessao: Record<string, unknown> = {}
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuarioDaSessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  // emailValido vai junto: lerDadosContrato o usa, e a checagem é pura (só o envio é fronteira).
  mock.module('@/lib/email', { namedExports: { enviarEmail: async () => ({ status: 'enviado', id: 'x' }), emailValido } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let enviarContratoAction: typeof import('./actions')['enviarContratoAction']
let salvarDadosContratoAction: typeof import('./actions')['salvarDadosContratoAction']
let vincularGrupoAction: typeof import('./actions')['vincularGrupoAction']
let ligarFichaALojaAction: typeof import('./actions')['ligarFichaALojaAction']
let registrarPrimeiroAcesso: typeof import('@/lib/primeiro-acesso')['registrarPrimeiroAcesso']
let situacaoMensalidade: typeof import('@/lib/mensalidade/bloqueio')['situacaoMensalidade']
let geral: Record<string, unknown> = {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows
const sha256 = (texto: string) => createHash('sha256').update(texto).digest('hex')
const CLAUSULA_34_NOVA = '3.4. Taxa de implantação: R$ 399,00, paga no primeiro acesso do CLIENTE ao sistema.'
const CLAUSULA_34_ZERO = '<p>3.4. Não há taxa de implantação. O acesso ao sistema é liberado ao fim da implantação.</p>'
const ACESSO = new Date('2026-11-09T15:00:00Z')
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
  ;({ enviarContratoAction, salvarDadosContratoAction, vincularGrupoAction, ligarFichaALojaAction } = await import('./actions'))
  ;({ registrarPrimeiroAcesso } = await import('@/lib/primeiro-acesso'))
  ;({ situacaoMensalidade } = await import('@/lib/mensalidade/bloqueio'))
  const base = await semearContaBase(db, { prefixo: P, nome: 'Admin', cnpj: '00000000869999' })
  geral = { id: await semearUsuario(db, base, { papel: 'admin_geral', rotulo: 'geral', semLoja: true }), papel: 'admin_geral' }
})

beforeEach(() => { usuarioDaSessao = geral })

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
  assert.equal((await situacaoMensalidade(a.grupoId, [], ACESSO)).bloqueado, false)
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
  assert.equal((await situacaoMensalidade(a.grupoId, [], ACESSO)).bloqueado, false)
  assert.equal((await situacaoMensalidade(b.grupoId, [], ACESSO)).bloqueado, true)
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
async function fichaDoGrupoDeDuasLojas(nome: string, o: Parameters<typeof semearAdesao>[2] & { primeiroAcesso?: boolean } = {}): Promise<Base & { adesaoId: string; segunda: string }> {
  const g = await semearContaBase(db, { prefixo: P, nome, cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(db, g.grupoId, nomeDeTeste(P, nome, 'Segunda'))
  const adesaoId = await semearAdesao(db, g, { versao: 2, ...o })
  if (o.primeiroAcesso) await db.execute(sql`update grupos set primeiro_acesso_em = '2026-11-09T15:00:00Z' where id = ${g.grupoId}`)
  return { ...g, adesaoId, segunda }
}
const fichaDa = async (id: string) => (await linhas(sql`
  select grupo_id, loja_id, loja_ligada_em is not null as ligada, valor_mensal::text as valor, taxa_implantacao::text as taxa, status, atualizado_por
  from adesoes_mova where id = ${id}`))[0]
const adesoesDoGrupo = (grupoId: string) => linhas(sql`
  select loja_id, valor::text as valor, vencimento::text as vencimento, status from mensalidades where grupo_id = ${grupoId} and tipo = 'adesao'`)

test('admin_geral liga a ficha à loja do grupo: grava a loja, a data da ligação e o autor, e nada mais', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Liga')
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.deepEqual(await fichaDa(g.adesaoId), {
    grupo_id: g.grupoId, loja_id: g.segunda, ligada: true, valor: '499.00', taxa: '399.00', status: 'pendente', atualizado_por: geral.id,
  })
  assert.deepEqual(await adesoesDoGrupo(g.grupoId), [], 'o grupo ainda não teve o 1º acesso: nada a cobrar')
})

test('grupo que já teve o 1º acesso: a ligação cria a adesão da loja ligada, com a taxa da ficha e vencendo no dia', async () => {
  const g = await fichaDoGrupoDeDuasLojas('LigaComAcesso', { primeiroAcesso: true })
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
  assert.deepEqual(await adesoesDoGrupo(g.grupoId), [{ loja_id: g.segunda, valor: '399.00', vencimento: hojeBrt(), status: 'aberta' }])
})

test('ligação sem adesão a cobrar: com taxa zero ou contrato v1, mesmo no grupo que já teve o 1º acesso, a ficha liga e a adesão não nasce', async () => {
  const semTaxa = await fichaDoGrupoDeDuasLojas('LigaSemTaxa', { primeiroAcesso: true, taxa: '0' })
  const v1 = await fichaDoGrupoDeDuasLojas('LigaV1', { primeiroAcesso: true, versao: 1 })
  for (const g of [semTaxa, v1]) {
    assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: true })
    assert.equal((await fichaDa(g.adesaoId)).loja_id, g.segunda)
    assert.deepEqual(await adesoesDoGrupo(g.grupoId), [], g.nome)
  }
})

test('loja de outro grupo, de outra Conta, id inexistente e id que não é UUID recebem a mesma frase, e a ficha não muda', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Recusa')
  const outroGrupoDaConta = await semearContaBase(db, { prefixo: P, nome: 'RecusaOutroGrupo', cnpj: cnpjDeTeste() })
  await db.execute(sql`update grupos set conta_id = ${g.contaId} where id = ${outroGrupoDaConta.grupoId}`)
  const outraConta = await semearContaBase(db, { prefixo: P, nome: 'RecusaOutraConta', cnpj: cnpjDeTeste() })
  const recusas = await Promise.all([outroGrupoDaConta.lojaId, outraConta.lojaId, '00000000-0000-4000-8000-0000000c0704', 'nao-e-uuid']
    .map(lojaId => ligarFichaALojaAction(g.adesaoId, lojaId)))
  assert.ok(recusas.every(r => !r.ok && r.erro === 'Loja não encontrada neste grupo'), JSON.stringify(recusas))
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)
})

test('o CD do grupo e a loja desativada são recusados, cada um com a sua frase', async () => {
  const g = await fichaDoGrupoDeDuasLojas('RecusaTipo')
  const [cd] = await linhas(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values (${nomeDeTeste(P, 'RecusaTipo', 'CD')}, 'C', 'R', ${g.grupoId}, 'cd') returning id`)
  await db.execute(sql`update lojas set ativa = false where id = ${g.segunda}`)
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, cd.id), { ok: false, erro: 'O CD não paga mensalidade' })
  assert.deepEqual(await ligarFichaALojaAction(g.adesaoId, g.segunda), { ok: false, erro: 'Loja desativada não gera cobrança' })
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)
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

test('só admin_geral liga: aux_adm e admin_socio são recusados e a ficha não muda', async () => {
  const g = await fichaDoGrupoDeDuasLojas('SoGeralLiga')
  for (const papel of ['aux_adm', 'admin_socio']) {
    usuarioDaSessao = { ...geral, papel }
    await assert.rejects(ligarFichaALojaAction(g.adesaoId, g.segunda), /Acesso restrito ao Admin Geral/, papel)
  }
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)
})

test('pedido forjado: campos a mais e o id da loja como objeto não gravam nada além da ligação', async () => {
  const g = await fichaDoGrupoDeDuasLojas('Forjada')
  const outra = await semearContaBase(db, { prefixo: P, nome: 'ForjadaOutra', cnpj: cnpjDeTeste() })
  const forjada = ligarFichaALojaAction as unknown as (...args: unknown[]) => ReturnType<typeof ligarFichaALojaAction>
  const comObjeto = await forjada(g.adesaoId, { id: g.segunda, grupoId: outra.grupoId })
  assert.deepEqual(comObjeto, { ok: false, erro: 'Loja não encontrada neste grupo' })
  assert.equal((await fichaDa(g.adesaoId)).loja_id, null)

  assert.deepEqual(await forjada(g.adesaoId, g.segunda, { grupoId: outra.grupoId, valorMensal: '1.00', taxaImplantacao: '0.00', status: 'processada', lojaId: outra.lojaId }), { ok: true })
  assert.deepEqual(await fichaDa(g.adesaoId), {
    grupo_id: g.grupoId, loja_id: g.segunda, ligada: true, valor: '499.00', taxa: '399.00', status: 'pendente', atualizado_por: geral.id,
  })
})
