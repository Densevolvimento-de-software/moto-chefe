// Open Finance pelos CNPJs do grupo (#634): Bancos e Cartões tratam como do grupo a conta cujo titular é qualquer CNPJ ATIVO de
// `cnpjs_grupo`, com ou sem `grupos.cnpj` (o grupo junto não tem). PIX e Despesas seguem por `grupos.cnpj`: neles, no grupo
// junto, só entra a conta escolhida por id. Só o fetch (o mcp.ai) é falso; credencial, CNPJs do grupo e Liberação são os de
// verdade, e o teste chama as mesmas funções que as páginas e as rotas chamam.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearDoisCnpjs, cnpjDeTeste } from '@/test/semear-conta'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'
import { sessaoDe } from '@/test/sessao'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { formatarCpfCnpj } from '@/lib/documento'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://mcp.invalido.test/global'
const envOriginal = process.env.MCPAI_ENDPOINT_URL

let cookieGrupo: string | undefined
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
} })

const PREFIXO = 'OFC634'
const CHAVE_BANCOS = 'bancos_conta_outro_cnpj'
const CHAVE_DESPESAS = 'despesas_conta_outro_cnpj'

type Db = typeof import('@/lib/db')['db']
type Schema = typeof import('@/lib/db/schema')
let db: Db
let schema: Schema
let cifrar: typeof import('@/lib/cripto')['cifrar']
let getGrupoAtivo: typeof import('@/lib/grupo')['getGrupoAtivo']
let saldosDaTelaBancos: typeof import('./bancos-saldos')['saldosDaTelaBancos']
let faturasDaTelaCartoes: typeof import('./cartoes-da-tela')['faturasDaTelaCartoes']
let sincronizarPix: typeof import('./pix-sync')['sincronizarPix']
let sincronizarSaidas: typeof import('@/app/(dashboard)/despesas/open-finance')['sincronizarSaidas']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ getGrupoAtivo } = await import('@/lib/grupo'))
  ;({ saldosDaTelaBancos } = await import('./bancos-saldos'))
  ;({ faturasDaTelaCartoes } = await import('./cartoes-da-tela'))
  ;({ sincronizarPix } = await import('./pix-sync'))
  ;({ sincronizarSaidas } = await import('@/app/(dashboard)/despesas/open-finance'))
  // As chaves são compartilhadas com os outros arquivos da liberação: esperar a vez, não apagar a linha deles.
  soltarTrava = await travarChaveDeTeste()
})

let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
const contaIds: string[] = []
beforeEach(async () => {
  await desligarLiberacao(db, CHAVE_BANCOS, CHAVE_DESPESAS)
  cookieGrupo = undefined
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
})
afterEach(() => { falso?.restaurar(); falso = undefined })
after(async () => {
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  await desligarLiberacao(db, CHAVE_BANCOS, CHAVE_DESPESAS)
  if (contaIds.length > 0) {
    // Estas tabelas referenciam o grupo sem cascata: os dois últimos testes (PIX e Despesas) gravam nelas.
    const gruposDaConta = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
    for (const tabela of ['pix_recebimentos_mcp', 'pix_mcp_sync_status', 'despesas_open_finance', 'despesas_of_sync_status', 'open_finance_contas_despesa']) {
      await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in ${gruposDaConta}`)
    }
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const instalar = (cenario: CenarioMcpai) => { falso = instalarMcpaiFalso(cenario) }
const idNovo = (rotulo: string) => `${rotulo}-${randomUUID()}`

type Grupo = {
  grupoId: string
  cnpjA: string
  cnpjB: string
  usuario: ReturnType<typeof sessaoDe> & { email: string }
}

/**
 * Grupo de uma Conta nova com 2 CNPJs (A, o do cadastro, e B). `chave` nula = sem chave própria (vale a conexão global);
 * `junto` zera `grupos.cnpj`, como o grupo que recebeu os outros; `bAtivo: false` desativa o CNPJ B; `pixIds` são os item_id
 * cadastrados no grupo (conta de outro CNPJ).
 */
async function semearGrupo({ chave = idNovo('https://mcp.invalido.test/chave'), junto = false, bAtivo = true, pixIds = [] }:
  { chave?: string | null; junto?: boolean; bAtivo?: boolean; pixIds?: string[] } = {}): Promise<Grupo> {
  const base = await semearDoisCnpjs(db, { prefixo: PREFIXO, nome: randomUUID() })
  contaIds.push(base.contaId)
  if (chave) await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(chave)} where id = ${base.grupoId}`)
  await db.update(schema.grupos).set({ mcpaiContasPixIds: pixIds, ...(junto ? { cnpj: null } : {}) }).where(eq(schema.grupos.id, base.grupoId))
  if (!bAtivo) await db.execute(sql`update cnpjs_grupo set ativo = false where id = ${base.cnpjBId}`)
  return { grupoId: base.grupoId, cnpjA: base.cnpjA, cnpjB: base.cnpjB, usuario: { ...sessaoDe(base, 'admin_socio', randomUUID()), email: `${randomUUID()}@teste.invalid` } }
}

// Como a página: o grupo ativo sai da sessão (cookie) e só ele, id e Conta, vai para a função da tela.
async function grupoDaPagina(g: Grupo) {
  cookieGrupo = g.grupoId
  const grupo = await getGrupoAtivo(g.usuario)
  return { id: grupo.id, contaId: grupo.contaId, cnpjDoCadastro: grupo.cnpj }
}
async function lerBancos(g: Grupo) {
  const { id, contaId } = await grupoDaPagina(g)
  const r = await saldosDaTelaBancos(g.usuario, { id, contaId }, () => {})
  if (!r.ok) assert.fail(r.erro)
  return r
}
async function lerCartoes(g: Grupo) {
  const { id, contaId } = await grupoDaPagina(g)
  const r = await faturasDaTelaCartoes({ id, contaId })
  if (!r.ok) assert.fail(r.erro)
  return r
}

const ids = (contas: { id: string }[]) => contas.map(c => c.id).sort()
const idsDosCartoes = (cartoes: { accountId: string }[]) => cartoes.map(c => c.accountId).sort()
const saldosPedidos = () => (falso?.chamadas ?? []).filter(c => c.ferramenta === 'openfinance_get_account_balance').flatMap(c => c.contaIds ?? []).sort()
const extratosLidos = () => (falso?.chamadas ?? []).filter(c => c.ferramenta === 'openfinance_list_transactions').flatMap(c => c.contaIds ?? []).sort()

// `titular` ausente = conta sem titular informado (o mcp.ai não manda `taxNumber` em toda conta).
const corrente = (id: string, titular: string | undefined, item: string, banco = 'Banco de teste') => ({
  id, item_id: item, bank: banco, subtype: 'CHECKING_ACCOUNT', number: '1', name: id, ...(titular ? { taxNumber: titular } : {}),
})
const cartao = (id: string, item: string) => ({ account_id: id, item_id: item, bank: 'Banco de teste', number: '4000', name: id })
const saldo = (id: string) => ({ account_id: id, balance: { balance: '10.00' }, realtime: true })

test('Bancos, grupo com 2 CNPJs e grupos.cnpj preenchido: a conta do CNPJ B entra no total junto com a do A', async () => {
  const g = await semearGrupo()
  instalar({ contas: { BANK: [corrente('c-a', g.cnpjA, 'i-a'), corrente('c-b', g.cnpjB, 'i-b')] }, saldos: [saldo('c-a'), saldo('c-b')] })
  const r = await lerBancos(g)
  assert.deepEqual(ids(r.contas), ['c-a', 'c-b'])
  assert.deepEqual(r.contasDeOutroCnpj, [])
})

test('Bancos: conta do CNPJ B cadastrada pelo item com a liberação ligada entra no total e não aparece também no bloco de outro CNPJ', async () => {
  const g = await semearGrupo({ pixIds: ['i-b'] })
  await ligarLiberacao(db, CHAVE_BANCOS, 'escolhidos', [g.grupoId])
  instalar({ contas: { BANK: [corrente('c-a', g.cnpjA, 'i-a'), corrente('c-b', g.cnpjB, 'i-b')] }, saldos: [saldo('c-a'), saldo('c-b')] })
  const r = await lerBancos(g)
  assert.deepEqual(ids(r.contas), ['c-a', 'c-b'])
  assert.deepEqual(r.contasDeOutroCnpj, [])
  assert.deepEqual(saldosPedidos(), ['c-a', 'c-b'])
})

test('Bancos, grupo junto (grupos.cnpj nulo): as contas dos dois CNPJs entram no total, mesmo com o titular formatado', async () => {
  const g = await semearGrupo({ junto: true })
  assert.equal((await grupoDaPagina(g)).cnpjDoCadastro, null)
  instalar({ contas: { BANK: [corrente('c-a', g.cnpjA, 'i-a'), corrente('c-b', formatarCpfCnpj(g.cnpjB), 'i-b')] }, saldos: [saldo('c-a'), saldo('c-b')] })
  const r = await lerBancos(g)
  assert.deepEqual(ids(r.contas), ['c-a', 'c-b'])
  assert.deepEqual(r.contasDeOutroCnpj, [])
})

test('Cartões, grupo junto: o cartão da conexão de cada CNPJ do grupo aparece, e o de conexão de titular de fora não', async () => {
  const g = await semearGrupo({ junto: true })
  instalar({
    contas: {
      BANK: [corrente('c-a', g.cnpjA, 'i-a'), corrente('c-b', g.cnpjB, 'i-b'), corrente('c-fora', cnpjDeTeste(), 'i-fora')],
      CREDIT: [cartao('k-a', 'i-a'), cartao('k-b', 'i-b'), cartao('k-fora', 'i-fora')],
    },
  })
  const r = await lerCartoes(g)
  assert.deepEqual(idsDosCartoes(r.cartoes), ['k-a', 'k-b'])
})

test('grupo junto, conta de CNPJ de fora do grupo cadastrada pelo item: só no bloco à parte, com saldo, fora do total; o cartão da conexão dela não aparece', async () => {
  const g = await semearGrupo({ junto: true, pixIds: ['i-fora'] })
  await ligarLiberacao(db, CHAVE_BANCOS, 'escolhidos', [g.grupoId])
  const cnpjFora = cnpjDeTeste()
  instalar({ contas: { BANK: [corrente('c-fora', cnpjFora, 'i-fora')], CREDIT: [cartao('k-fora', 'i-fora')] }, saldos: [saldo('c-fora')] })
  const bancos = await lerBancos(g)
  assert.deepEqual(bancos.contas, [])
  assert.deepEqual(bancos.contasDeOutroCnpj.map(c => ({ id: c.id, cnpj: c.cnpj })), [{ id: 'c-fora', cnpj: cnpjFora }])
  assert.deepEqual((await lerCartoes(g)).cartoes, [])
})

test('grupo junto, conta sem titular informado: com a liberação ligada fica no bloco à parte, fora do total; desligada, fora de tudo e sem pedir saldo', async () => {
  const g = await semearGrupo({ junto: true, pixIds: ['i-sem'] })
  const contas = { BANK: [corrente('c-sem', undefined, 'i-sem')], CREDIT: [cartao('k-sem', 'i-sem')] }
  const saldos = [saldo('c-sem')]

  await ligarLiberacao(db, CHAVE_BANCOS, 'escolhidos', [g.grupoId])
  instalar({ contas, saldos })
  const ligada = await lerBancos(g)
  assert.deepEqual(ligada.contas, [])
  assert.deepEqual(ids(ligada.contasDeOutroCnpj), ['c-sem'])
  // Titular ausente sai como null (não informado).
  assert.equal(ligada.contasDeOutroCnpj[0]?.cnpj, null)
  assert.deepEqual((await lerCartoes(g)).cartoes, [])
  falso?.restaurar()

  await desligarLiberacao(db, CHAVE_BANCOS)
  instalar({ contas, saldos })
  const desligada = await lerBancos(g)
  assert.deepEqual(desligada.contas, [])
  assert.deepEqual(desligada.contasDeOutroCnpj, [])
  assert.deepEqual(saldosPedidos(), [])
})

test('conta com taxNumber vazio ou só espaços, com a liberação ligada: vai ao bloco à parte com cnpj null', async () => {
  const g = await semearGrupo({ junto: true, pixIds: ['i-vazio', 'i-espaco'] })
  await ligarLiberacao(db, CHAVE_BANCOS, 'escolhidos', [g.grupoId])
  instalar({
    contas: { BANK: [{ ...corrente('c-vazio', undefined, 'i-vazio'), taxNumber: '' }, { ...corrente('c-espaco', undefined, 'i-espaco'), taxNumber: '  ' }] },
    saldos: [saldo('c-vazio'), saldo('c-espaco')],
  })
  const r = await lerBancos(g)
  assert.deepEqual(r.contas, [])
  assert.deepEqual(r.contasDeOutroCnpj.map(c => ({ id: c.id, cnpj: c.cnpj })).sort((a, b) => a.id.localeCompare(b.id)), [
    { id: 'c-espaco', cnpj: null },
    { id: 'c-vazio', cnpj: null },
  ])
})

test('CNPJ desativado do grupo não conta: a conta e o cartão dele ficam fora de Bancos e Cartões', async () => {
  const g = await semearGrupo({ bAtivo: false })
  instalar({
    contas: { BANK: [corrente('c-a', g.cnpjA, 'i-a'), corrente('c-b', g.cnpjB, 'i-b')], CREDIT: [cartao('k-a', 'i-a'), cartao('k-b', 'i-b')] },
    saldos: [saldo('c-a'), saldo('c-b')],
  })
  const bancos = await lerBancos(g)
  assert.deepEqual(ids(bancos.contas), ['c-a'])
  assert.deepEqual(bancos.contasDeOutroCnpj, [])
  assert.deepEqual(saldosPedidos(), ['c-a'])
  assert.deepEqual(idsDosCartoes((await lerCartoes(g)).cartoes), ['k-a'])
})

test('Conta B não vê conta nem cartão do CNPJ da Conta A, e a Conta A não vê os da B; o saldo da conta alheia não é pedido', async () => {
  const a = await semearGrupo({ junto: true })
  const cnpjDeB = cnpjDeTeste()
  const baseB = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj: cnpjDeB })
  contaIds.push(baseB.contaId)
  const b: Grupo = { grupoId: baseB.grupoId, cnpjA: cnpjDeB, cnpjB: cnpjDeB, usuario: { ...sessaoDe(baseB, 'admin_socio', randomUUID()), email: `${randomUUID()}@teste.invalid` } }
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(idNovo('https://mcp.invalido.test/chave'))} where id = ${b.grupoId}`)

  // A mesma conexão enxerga os CNPJs das duas Contas; o que separa é a lista de CNPJs de cada grupo.
  const conexao: CenarioMcpai = {
    contas: {
      BANK: [corrente('c-a1', a.cnpjA, 'i-a1'), corrente('c-a2', a.cnpjB, 'i-a2'), corrente('c-b', b.cnpjA, 'i-b')],
      CREDIT: [cartao('k-a1', 'i-a1'), cartao('k-a2', 'i-a2'), cartao('k-b', 'i-b')],
    },
    saldos: [saldo('c-a1'), saldo('c-a2'), saldo('c-b')],
  }
  instalar(conexao)
  assert.deepEqual(ids((await lerBancos(a)).contas), ['c-a1', 'c-a2'])
  assert.deepEqual(idsDosCartoes((await lerCartoes(a)).cartoes), ['k-a1', 'k-a2'])
  assert.deepEqual(saldosPedidos(), ['c-a1', 'c-a2'])
  falso?.restaurar()

  instalar(conexao)
  assert.deepEqual(ids((await lerBancos(b)).contas), ['c-b'])
  assert.deepEqual(idsDosCartoes((await lerCartoes(b)).cartoes), ['k-b'])
  assert.deepEqual(saldosPedidos(), ['c-b'])
})

test('sem chave própria (conexão global), grupo com 2 CNPJs: as contas dos dois CNPJs entram, a do CNPJ de outra Conta não, e só a URL global é chamada', async () => {
  const g = await semearGrupo({ chave: null })
  const cnpjDaOutraConta = cnpjDeTeste()
  const outra = await semearContaBase(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj: cnpjDaOutraConta })
  contaIds.push(outra.contaId)
  instalar({
    contas: { BANK: [corrente('c-a', g.cnpjA, 'i-a'), corrente('c-b', g.cnpjB, 'i-b'), corrente('c-outra', cnpjDaOutraConta, 'i-outra')] },
    saldos: [saldo('c-a'), saldo('c-b'), saldo('c-outra')],
  })
  const r = await lerBancos(g)
  assert.deepEqual(ids(r.contas), ['c-a', 'c-b'])
  assert.deepEqual(saldosPedidos(), ['c-a', 'c-b'])
  assert.deepEqual([...new Set(falso?.chamadas.map(c => c.url))], [GLOBAL])
})

// ─── PIX e Despesas: a regra não muda (por grupos.cnpj) ───────────────────────────────────────────────────────────────

const credito = (id: string, quando: string) => ({ id, date: quando, amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'PIX ficticio' })
const debito = (id: string, quando: string) => ({ id, date: quando, amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'PIX ficticio' })

test('PIX do grupo junto: só a conta escolhida por id entra; a de outro CNPJ do grupo, não escolhida, nem tem o extrato lido', async () => {
  const g = await semearGrupo({ junto: true, pixIds: ['i-x'] })
  const [x, y] = [idNovo('conta-x'), idNovo('conta-y')]
  const [txX, txY] = [idNovo('tx'), idNovo('tx')]
  const recente = new Date(Date.now() - 3_600_000).toISOString()
  instalar({
    contas: { BANK: [corrente(x, g.cnpjA, 'i-x'), corrente(y, g.cnpjB, 'i-y')] },
    extratos: { [x]: [credito(txX, recente)], [y]: [credito(txY, recente)] },
  })
  // Como a rota: o grupo sai da sessão e o CNPJ do cadastro (nulo no grupo junto) vira texto vazio.
  const { id, cnpjDoCadastro } = await grupoDaPagina(g)
  const r = await sincronizarPix({ id, cnpj: cnpjDoCadastro ?? '' })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  const gravadas = await db.select({ transacaoId: schema.pixRecebimentosMcp.transacaoId }).from(schema.pixRecebimentosMcp).where(eq(schema.pixRecebimentosMcp.grupoId, id))
  assert.deepEqual(gravadas.map(l => l.transacaoId).filter(t => [txX, txY].includes(t)), [txX])
  assert.deepEqual(extratosLidos(), [x])
})

test('Despesas do grupo junto: a linha por banco não alcança a conta de outro CNPJ do grupo; entra só a liberada conta a conta', async () => {
  const g = await semearGrupo({ junto: true })
  await ligarLiberacao(db, CHAVE_DESPESAS, 'escolhidos', [g.grupoId])
  const [x, y] = [idNovo('conta-x'), idNovo('conta-y')]
  const [txX, txY] = [idNovo('tx'), idNovo('tx')]
  const depois = '2026-09-02T12:00:00.000Z'
  await db.insert(schema.openFinanceContasDespesa).values([
    { grupoId: g.grupoId, banco: 'Banco Y', inicioEm: null },
    { grupoId: g.grupoId, banco: 'Banco X', contaId: x, inicioEm: new Date('2026-09-01T03:00:00.000Z') },
  ])
  instalar({
    contas: { BANK: [corrente(x, g.cnpjA, 'i-x', 'Banco X'), corrente(y, g.cnpjB, 'i-y', 'Banco Y')] },
    extratos: { [x]: [debito(txX, depois)], [y]: [debito(txY, depois)] },
  })
  const { id, cnpjDoCadastro } = await grupoDaPagina(g)
  const r = await sincronizarSaidas({ id, cnpj: cnpjDoCadastro ?? '' }, 'forcado')
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  const gravadas = await db.select({ transacaoId: schema.despesasOpenFinance.transacaoId }).from(schema.despesasOpenFinance).where(eq(schema.despesasOpenFinance.grupoId, id))
  assert.deepEqual(gravadas.map(l => l.transacaoId).filter(t => [txX, txY].includes(t)), [txX])
  assert.deepEqual(extratosLidos(), [x])
})
