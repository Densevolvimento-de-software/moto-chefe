// Bancos e Cartões do grupo convertido (#634, PR7): mostram a lista AO VIVO da URL própria do grupo, de qualquer titular e sem titular, menos o titular que é
// loja de outra Rede; as respostas de PIX e Despesas não filtram. Fora do fluxo (chave desligada, sem conversão, sem URL própria) a tela segue como hoje.
// Só o mcp.ai é falso (fetch); a chave, a conversão, as linhas guardadas e o titular de outra Rede rodam no Postgres descartável. O teste chama as mesmas
// funções que as páginas chamam (`saldosDaTelaBancos`, `faturasDaTelaCartoes`); só o título dos blocos à parte é conferido na página renderizada.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { ReactElement } from 'react'
import { prerender } from 'react-dom/static'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearGrupo as semearGrupoNaConta } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'
import { sessaoDe } from '@/test/sessao'
import { textoVisivel } from '@/test/texto-visivel'
import {
  apagarRedesDoTeste, conta, converterGrupoNaBase, novoId, semearLinha, semearRedeComAdmin, urlsAbertas as urlsAbertasDe, type Rede as RedeSemeada, type SementeDaConta,
} from '@/test/open-finance-sync-semente'
import { formatarCpfCnpj } from '@/lib/documento'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://mcp.invalido.test/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL

let cookieGrupo: string | undefined
// Quem as páginas veem como usuário logado (`getUsuarioLogado`, trocado em `before`).
let usuarioDaPagina: Record<string, unknown> = {}
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
} })

const PREFIXO = 'BCPC634'
const CHAVE = 'open_finance_por_conta'
const CHAVE_ANTIGA = 'bancos_conta_outro_cnpj'
const FRASE_DO_BANCO = 'Erro ao ler as contas do grupo'
// O erro do Drizzle traz o SQL e os parâmetros (titular). Nada disto pode chegar à tela nem ao log.
const ERRO_COM_SQL = 'select "id" from "cnpjs_grupo" where "cnpj" = $1 -- params: 99887766000155'

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let saldosDaTelaBancos: typeof import('./bancos-saldos')['saldosDaTelaBancos']
let faturasDaTelaCartoes: typeof import('./cartoes-da-tela')['faturasDaTelaCartoes']
let PaginaBancos: typeof import('@/app/(dashboard)/admin/bancos/page')['default']
let PaginaCartoes: typeof import('@/app/(dashboard)/cartoes/page')['default']
let soltarTrava: () => Promise<void>
// Fazem uma leitura do banco lançar um erro com SQL na mensagem, como o do Drizzle: a conferência do titular de outra Rede, a conversão do grupo e a URL própria dele;
// fora de cada caso a leitura é a de verdade.
let falharTitular = false
let falharConversao = false
let falharUrlPropria = false
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  const respostas = await import('@/lib/open-finance-respostas')
  mock.module('@/lib/open-finance-respostas', { namedExports: {
    ...respostas,
    titularDeOutraRede: (...args: Parameters<typeof respostas.titularDeOutraRede>) => {
      if (falharTitular) throw new Error(ERRO_COM_SQL)
      return respostas.titularDeOutraRede(...args)
    },
    grupoConvertido: (...args: Parameters<typeof respostas.grupoConvertido>) => {
      if (falharConversao) throw new Error(ERRO_COM_SQL)
      return respostas.grupoConvertido(...args)
    },
  } })
  const credencial = await import('@/lib/mcpai-credencial')
  mock.module('@/lib/mcpai-credencial', { namedExports: {
    ...credencial,
    credencialMcpDoGrupoPorId: (...args: Parameters<typeof credencial.credencialMcpDoGrupoPorId>) => {
      if (falharUrlPropria) throw new Error(ERRO_COM_SQL)
      return credencial.credencialMcpDoGrupoPorId(...args)
    },
  } })
  ;({ saldosDaTelaBancos } = await import('./bancos-saldos'))
  ;({ faturasDaTelaCartoes } = await import('./cartoes-da-tela'))
  // As páginas entram depois da troca do usuário logado; o resto do `auth` e do `navigation` é o de verdade.
  const auth = await import('@/lib/auth')
  mock.module('@/lib/auth', { namedExports: { ...auth, getUsuarioLogado: async () => usuarioDaPagina } })
  const navegacao = await import('next/navigation')
  mock.module('next/navigation', { namedExports: {
    ...navegacao, redirect: (destino: string) => { throw new Error(`redirect ${destino}`) },
    useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams(),
  } })
  ;({ default: PaginaBancos } = await import('@/app/(dashboard)/admin/bancos/page'))
  ;({ default: PaginaCartoes } = await import('@/app/(dashboard)/cartoes/page'))
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
beforeEach(async () => {
  await ligarLiberacao(db, CHAVE, 'todos')
  await desligarLiberacao(db, CHAVE_ANTIGA)
  cookieGrupo = undefined
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
})
afterEach(async () => {
  falharTitular = false
  falharConversao = false
  falharUrlPropria = false
  falso?.restaurar()
  falso = undefined
  mock.restoreAll()
  await desligarLiberacao(db, CHAVE, CHAVE_ANTIGA)
})
after(async () => {
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  await apagarRedesDoTeste(db, { contaIds, prefixo: PREFIXO, tabelasDoGrupo: [] })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// ─── Fixtures ────────────────────────────────────────────────────────────────

type Grupo = RedeSemeada & { sessao: ReturnType<typeof sessaoDe> & { email: string } }

/** Uma Rede nova (Conta e grupo de uma loja, com a URL própria cifrada) e quem usa a tela: o sócio, com o grupo no cookie da sessão. */
async function rede(rotulo: string, o: { url?: string | null; ids?: string[] } = {}): Promise<Grupo> {
  const r = await semearRedeComAdmin(db, PREFIXO, rotulo, o)
  contaIds.push(r.contaId)
  return { ...r, sessao: { ...sessaoDe(r, 'admin_socio', randomUUID()), email: `${randomUUID()}@teste.invalid` } }
}
const convertida = async (rotulo: string, o: { url?: string | null; ids?: string[] } = {}) => {
  const g = await rede(rotulo, o)
  await converterGrupoNaBase(db, g)
  return g
}
/** Outro grupo da MESMA Rede (Conta), com o CNPJ dele. */
async function outroGrupoDaRede(g: Grupo, rotulo: string) {
  const cnpj = cnpjDeTeste()
  const { grupoId } = await semearGrupoNaConta(db, g.contaId, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj })
  return { grupoId, contaId: g.contaId, cnpj, nome: rotulo }
}

const instalar = (cenario: CenarioMcpai) => { falso = instalarMcpaiFalso(cenario) }
const linha = (g: Pick<Grupo, 'grupoId' | 'contaId'>, contaMcpai: string, o: SementeDaConta = {}) => semearLinha(db, g, contaMcpai, o)

async function bancos(g: Grupo) {
  cookieGrupo = g.grupoId
  return saldosDaTelaBancos(g.sessao, { id: g.grupoId, contaId: g.contaId }, () => {})
}
async function cartoes(g: Grupo) {
  cookieGrupo = g.grupoId
  return faturasDaTelaCartoes({ id: g.grupoId, contaId: g.contaId })
}
async function bancosOk(g: Grupo) {
  const r = await bancos(g)
  if (!r.ok) assert.fail(r.erro)
  return r
}
async function cartoesOk(g: Grupo) {
  const r = await cartoes(g)
  if (!r.ok) assert.fail(r.erro)
  return r
}

const saldo = (id: string) => ({ account_id: id, balance: { balance: '10.00' }, realtime: true })
/** Cartão da conexão `item`: a lista de cartões (CREDIT) não traz titular, ele vem da conta bancária da mesma conexão. */
const cartao = (id: string, item: string, o: Record<string, unknown> = {}) => ({ account_id: id, item_id: item, bank: 'Banco A', number: '4000', name: id, ...o })
/** A corrente de uma conexão escolhida (`conta` dá uma conexão por conta). */
const naConexao = (c: ReturnType<typeof conta>, item: string) => ({ ...c, item_id: item })
const FATURAS = { faturas: [{ id: 'f1', dueDate: '2026-12-11', totalAmount: '100.00', billClosingDate: '2026-12-01' }], lancamentos: [{ id: 'l1', date: '2026-11-20', description: 'Compra de teste', amount: '100.00' }] }

const ids = (contas: { id: string }[]) => contas.map(c => c.id).sort()
const idsDosCartoes = (lista: { accountId: string }[]) => lista.map(c => c.accountId).sort()
const chamadasDe = (ferramenta: string) => (falso?.chamadas ?? []).filter(c => c.ferramenta === ferramenta).flatMap(c => c.contaIds ?? []).sort()
const saldosPedidos = () => chamadasDe('openfinance_get_account_balance')
const faturasPedidas = () => chamadasDe('openfinance_list_credit_card_bills')
const lancamentosPedidos = () => chamadasDe('openfinance_list_transactions')
const urlsAbertas = () => urlsAbertasDe(falso)
const dasLinhas = async (g: Pick<Grupo, 'grupoId'>) =>
  execRows(sql`select conta_mcpai, tipo, vista_em, ausente_desde from open_finance_contas where grupo_id = ${g.grupoId} order by conta_mcpai`)

// ─── Bancos: as contas que aparecem ─────────────────────────────────────────

test('E8 Bancos: corrente de titular fora do MOVA, sem titular e de CPF aparecem à parte, com saldo, e só a do CNPJ do grupo entra no total', async () => {
  const g = await convertida('g')
  const [propria, fora, semTitular, cpf] = [novoId('propria'), novoId('fora'), novoId('sem'), novoId('cpf')]
  const [cnpjFora, cpfDoSocio] = [cnpjDeTeste(), '52998224725']
  instalar({
    contas: { BANK: [conta(propria, { titular: g.cnpj }), conta(fora, { titular: cnpjFora }), conta(semTitular), conta(cpf, { titular: cpfDoSocio })] },
    saldos: [saldo(propria), saldo(fora), saldo(semTitular), saldo(cpf)],
  })

  const r = await bancosOk(g)
  assert.deepEqual(ids(r.contas), [propria])
  const porId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id)
  assert.deepEqual(r.contasDeOutroCnpj.map(c => ({ id: c.id, titularDocumento: c.titularDocumento })).sort(porId),
    [{ id: cpf, titularDocumento: cpfDoSocio }, { id: fora, titularDocumento: cnpjFora }, { id: semTitular, titularDocumento: null }].sort(porId))
  assert.deepEqual(saldosPedidos(), [propria, fora, semTitular, cpf].sort())
  // R2: a URL global (definida no teste) nunca é aberta; só a própria do grupo.
  assert.deepEqual(urlsAbertas(), [g.url])
})

test('conta com "Não" nas duas respostas e conta nova sem linha guardada aparecem à parte; a sumida não, e nada é gravado', async () => {
  const g = await convertida('g')
  const [naoNao, nova, sumida, comSim, travada] = [novoId('naonao'), novoId('nova'), novoId('sumida'), novoId('sim'), novoId('travada')]
  const outro = await outroGrupoDaRede(g, 'h')
  await linha(g, naoNao, { pix: false, despesa: false })
  await linha(g, sumida, { ausenteDesde: new Date('2026-12-05T12:00:00Z') })
  await linha(g, comSim, { pix: true, despesa: true })
  // Com "Sim" no PIX em outro grupo da mesma Rede (a pergunta dela fica travada aqui), a conta aparece em Bancos do mesmo jeito.
  await linha(g, travada)
  await linha(outro, travada, { pix: true })
  const antes = await dasLinhas(g)
  instalar({
    contas: { BANK: [conta(naoNao, { titular: cnpjDeTeste() }), conta(nova, { titular: cnpjDeTeste() }), conta(comSim), conta(travada)] },
    saldos: [saldo(naoNao), saldo(nova), saldo(comSim), saldo(travada)],
  })

  const r = await bancosOk(g)
  assert.deepEqual(ids(r.contasDeOutroCnpj), [comSim, naoNao, nova, travada].sort())
  assert.deepEqual(ids(r.contas), [])
  // Bancos só lê: a conta nova segue sem linha e a sumida segue marcada, como estavam.
  assert.deepEqual(await dasLinhas(g), antes)
})

test('conta de outro grupo da mesma Rede aparece à parte, sem dizer o grupo', async () => {
  const g = await convertida('g')
  const h = await outroGrupoDaRede(g, 'grupo-vizinho')
  const x = novoId('x')
  instalar({ contas: { BANK: [conta(x, { titular: h.cnpj })] }, saldos: [saldo(x)] })

  const r = await bancosOk(g)
  assert.deepEqual(r.contasDeOutroCnpj.map(c => ({ id: c.id, titularDocumento: c.titularDocumento })), [{ id: x, titularDocumento: h.cnpj }])
  assert.deepEqual(r.contas, [])
  assert.equal(JSON.stringify(r).includes(h.nome), false, 'o nome do outro grupo não sai')
})

test('a linha guardada por outro grupo da mesma Rede não esconde a conta neste grupo', async () => {
  const outra = await rede('outra')
  const g = await convertida('g')
  const h = await outroGrupoDaRede(g, 'grupo-vizinho')
  const x = novoId('x')
  await linha(h, x, { titularDocumento: outra.cnpj })
  instalar({ contas: { BANK: [conta(x)] }, saldos: [saldo(x)] })

  assert.deepEqual(ids((await bancosOk(g)).contasDeOutroCnpj), [x])
})

test('poupança fica fora de Bancos, de qualquer titular, e o saldo dela não é pedido', async () => {
  const g = await convertida('g')
  const [poupanca, corrente] = [novoId('poupanca'), novoId('corrente')]
  instalar({
    contas: { BANK: [conta(poupanca, { titular: g.cnpj, subtype: 'SAVINGS_ACCOUNT' }), conta(corrente)] },
    saldos: [saldo(poupanca), saldo(corrente)],
  })

  const r = await bancosOk(g)
  assert.deepEqual(ids(r.contas), [])
  assert.deepEqual(ids(r.contasDeOutroCnpj), [corrente])
  assert.deepEqual(saldosPedidos(), [corrente])
})

test('E10 Bancos: titular de loja de outra Rede, ao vivo (com pontos) ou só guardado, fica fora de tudo, com a chave antiga ligada e a conexão nos ids do PIX', async () => {
  const outra = await rede('outra')
  const [aoVivo, guardada, legitima] = [novoId('aovivo'), novoId('guardada'), novoId('legitima')]
  const g = await convertida('g', { ids: [`cx-${aoVivo}`, `cx-${guardada}`] })
  await ligarLiberacao(db, CHAVE_ANTIGA, 'todos')
  // A guardada: o banco não manda o titular agora, mas a leitura anterior guardou o CNPJ da outra Rede.
  await linha(g, guardada, { titularDocumento: outra.cnpj })
  instalar({
    contas: { BANK: [conta(aoVivo, { titular: formatarCpfCnpj(outra.cnpj) }), conta(guardada), conta(legitima, { titular: cnpjDeTeste() })] },
    saldos: [saldo(aoVivo), saldo(guardada), saldo(legitima)],
  })

  const r = await bancosOk(g)
  assert.deepEqual(ids(r.contas), [])
  assert.deepEqual(ids(r.contasDeOutroCnpj), [legitima])
  assert.deepEqual(saldosPedidos(), [legitima])
  const visto = JSON.stringify(r)
  for (const segredo of [outra.cnpj, formatarCpfCnpj(outra.cnpj), aoVivo, guardada, outra.nome]) assert.equal(visto.includes(segredo), false, 'nada da outra Rede sai na resposta')
})

test('rótulo: banco e final da conta, nunca o marketingName (traz agência e conta) nem o número inteiro', async () => {
  const g = await convertida('g')
  const [comBanco, semBanco] = [novoId('com'), novoId('sem')]
  instalar({
    contas: { BANK: [
      { ...conta(comBanco, { bank: 'Banco Exemplo' }), name: 'Conta PJ', marketingName: 'Agência: 0001 | Conta: 00098765-4', number: '00098765-4' },
      { ...conta(semBanco), bank: null, name: null, marketingName: 'Agência: 0002 | Conta: 00011111-2', number: '00011111-2' },
    ] },
    saldos: [saldo(comBanco), saldo(semBanco)],
  })

  const r = await bancosOk(g)
  const rotulos = Object.fromEntries(r.contasDeOutroCnpj.map(c => [c.id, { banco: c.banco, numero: c.numero }]))
  assert.deepEqual(rotulos, { [comBanco]: { banco: 'Banco Exemplo', numero: 'final 7654' }, [semBanco]: { banco: 'Banco não informado', numero: 'final 1112' } })
  const visto = JSON.stringify(r)
  for (const proibido of ['Agência', '00098765-4', '00011111-2', '0009876']) assert.equal(visto.includes(proibido), false, proibido)
})

test('Bancos, só cartão na URL: nenhuma conta, como hoje', async () => {
  const g = await convertida('g')
  instalar({ contas: { BANK: [], CREDIT: [cartao('k-1', 'cx-1')] } })

  const r = await bancosOk(g)
  assert.deepEqual([r.contas, r.contasDeOutroCnpj], [[], []])
  assert.deepEqual(saldosPedidos(), [])
})

// ─── Cartões ─────────────────────────────────────────────────────────────────

test('E9 Cartões: cartão de conexão de titular fora do MOVA e de conexão sem conta bancária aparecem em bloco à parte, com as faturas; o do grupo fica no dele', async () => {
  const g = await convertida('g')
  const [titularFora, cnpjFora] = [novoId('c-fora'), cnpjDeTeste()]
  instalar({
    contas: {
      BANK: [naConexao(conta(novoId('c-g'), { titular: g.cnpj }), 'i-g'), naConexao(conta(titularFora, { titular: cnpjFora }), 'i-fora')],
      CREDIT: [cartao('k-g', 'i-g'), cartao('k-fora', 'i-fora'), cartao('k-sem', 'i-sem')],
    },
    cartoes: FATURAS,
  })

  const r = await cartoesOk(g)
  assert.deepEqual(idsDosCartoes(r.cartoes), ['k-g'])
  assert.deepEqual(r.cartoesDeOutroTitular.map(c => ({ id: c.accountId, titularDocumento: c.titularDocumento })).sort((a, b) => a.id.localeCompare(b.id)),
    [{ id: 'k-fora', titularDocumento: cnpjFora }, { id: 'k-sem', titularDocumento: null }])
  for (const c of [...r.cartoes, ...r.cartoesDeOutroTitular]) assert.equal(c.faturas.length > 0, true, `faturas de ${c.accountId}`)
  assert.deepEqual(faturasPedidas(), ['k-fora', 'k-g', 'k-sem'])
  assert.deepEqual(urlsAbertas(), [g.url])
})

test('rótulo do cartão: banco e final, sem o nome cru que o banco manda', async () => {
  const g = await convertida('g')
  instalar({ contas: { BANK: [], CREDIT: [cartao('k-1', 'i-1', { bank: 'Banco Exemplo', name: 'Mastercard Exemplo Gold 0001-98765', number: '1234' })] }, cartoes: FATURAS })

  const r = await cartoesOk(g)
  const [c] = r.cartoesDeOutroTitular
  assert.deepEqual({ banco: c.banco, nome: c.nome, final: c.final }, { banco: 'Banco Exemplo', nome: null, final: '1234' })
  assert.equal(JSON.stringify(r).includes('Mastercard Exemplo'), false)
})

test('E10 Cartões: cartão de titular de outra Rede (conexão, conexão com 2 titulares ou titular guardado) fica fora, e fatura nem lançamento dele são pedidos', async () => {
  const outra = await rede('outra')
  const g = await convertida('g')
  const [titularG, doutra, mista1, mista2] = [novoId('b-g'), novoId('b-outra'), novoId('b-mista1'), novoId('b-mista2')]
  // k-guardado: a conexão traz conta do grupo (hoje o cartão aparece), mas a linha guardada do cartão diz titular de outra Rede.
  await linha(g, 'k-guardado', { tipo: 'cartao', titularDocumento: outra.cnpj })
  instalar({
    contas: {
      BANK: [
        naConexao(conta(titularG, { titular: g.cnpj }), 'i-g'),
        naConexao(conta(doutra, { titular: formatarCpfCnpj(outra.cnpj) }), 'i-outra'),
        naConexao(conta(mista1, { titular: g.cnpj }), 'i-mista'), naConexao(conta(mista2, { titular: outra.cnpj }), 'i-mista'),
      ],
      CREDIT: [cartao('k-g', 'i-g'), cartao('k-outra', 'i-outra'), cartao('k-mista', 'i-mista'), cartao('k-guardado', 'i-g')],
    },
    cartoes: FATURAS,
  })

  const r = await cartoesOk(g)
  assert.deepEqual(idsDosCartoes(r.cartoes), ['k-g'])
  assert.deepEqual(r.cartoesDeOutroTitular, [])
  assert.deepEqual(faturasPedidas(), ['k-g'])
  assert.deepEqual(lancamentosPedidos(), ['k-g'])
  const visto = JSON.stringify(r)
  for (const segredo of [outra.cnpj, formatarCpfCnpj(outra.cnpj), 'k-outra', 'k-mista', 'k-guardado', outra.nome]) assert.equal(visto.includes(segredo), false, segredo)
})

test('E10 Cartões: o titular de outra Rede guardado numa conta bancária da mesma conexão esconde o cartão, mesmo com a lista ao vivo sem o titular', async () => {
  const outra = await rede('outra')
  const g = await convertida('g')
  const [guardada, sumida, deFora] = [novoId('b-guardada'), novoId('b-sumida'), novoId('b-fora')]
  // O banco não manda o titular agora, mas a leitura anterior o guardou: do mesmo jeito que a conta some de Bancos, o cartão novo da conexão (sem linha própria) some de Cartões.
  await linha(g, guardada, { titularDocumento: outra.cnpj, itemMcpai: 'i-guardada' })
  // A conta da conexão já saiu da lista ao vivo, mas ficou guardada como sumida: a conexão segue sendo de quem era.
  await linha(g, sumida, { titularDocumento: outra.cnpj, itemMcpai: 'i-sumida', ausenteDesde: new Date('2026-12-05T12:00:00Z') })
  // Controle: titular guardado fora do MOVA não esconde nada.
  await linha(g, deFora, { titularDocumento: cnpjDeTeste(), itemMcpai: 'i-fora' })
  instalar({
    contas: {
      BANK: [naConexao(conta(guardada), 'i-guardada'), naConexao(conta(deFora), 'i-fora')],
      CREDIT: [cartao('k-guardada', 'i-guardada'), cartao('k-sumida', 'i-sumida'), cartao('k-fora', 'i-fora')],
    },
    cartoes: FATURAS,
  })

  const r = await cartoesOk(g)
  assert.deepEqual([idsDosCartoes(r.cartoes), idsDosCartoes(r.cartoesDeOutroTitular)], [[], ['k-fora']])
  assert.deepEqual(faturasPedidas(), ['k-fora'])
  assert.deepEqual(lancamentosPedidos(), ['k-fora'])
  const visto = JSON.stringify(r)
  for (const segredo of [outra.cnpj, formatarCpfCnpj(outra.cnpj), 'k-guardada', 'k-sumida', outra.nome]) assert.equal(visto.includes(segredo), false, segredo)
})

test('Cartões: o titular guardado numa conta da mesma conexão em outro grupo ou em outra Rede não esconde o cartão deste grupo', async () => {
  const outra = await rede('outra')
  const terceira = await rede('terceira')
  const g = await convertida('g')
  const vizinho = await outroGrupoDaRede(g, 'grupo-vizinho')
  const outroGrupo = await convertida('b')
  const x = novoId('x')
  // A mesma conexão, guardada por um grupo vizinho da mesma Rede e por um grupo de outra Rede, cada um com o titular de uma Rede que não é a de G.
  await linha(vizinho, x, { titularDocumento: outra.cnpj, itemMcpai: 'i-x' })
  await linha(outroGrupo, x, { titularDocumento: terceira.cnpj, itemMcpai: 'i-x' })
  instalar({ contas: { BANK: [naConexao(conta(x), 'i-x')], CREDIT: [cartao('k-x', 'i-x')] }, cartoes: FATURAS })

  assert.deepEqual(idsDosCartoes((await cartoesOk(g)).cartoesDeOutroTitular), ['k-x'])
  assert.deepEqual(faturasPedidas(), ['k-x'])
})

// ─── Fora do fluxo: como hoje ────────────────────────────────────────────────

const FORA_DO_FLUXO: { rotulo: string; preparar: () => Promise<Grupo>; url: (g: Grupo) => string | null }[] = [
  { rotulo: 'chave desligada', url: g => g.url, preparar: async () => { await desligarLiberacao(db, CHAVE); return convertida('g') } },
  { rotulo: 'chave ligada e grupo sem conversão', url: g => g.url, preparar: () => rede('g') },
  { rotulo: 'convertido, sem URL própria (vale a conexão global)', url: () => GLOBAL, preparar: () => convertida('g', { url: null }) },
]
for (const { rotulo, preparar, url } of FORA_DO_FLUXO) {
  test(`E22 guarda (${rotulo}): Bancos e Cartões ficam como hoje, só com o CNPJ do grupo, e a conta de outro titular não aparece`, async () => {
    const g = await preparar()
    const [propria, fora] = [novoId('propria'), novoId('fora')]
    instalar({
      contas: { BANK: [naConexao(conta(propria, { titular: g.cnpj }), 'i-g'), naConexao(conta(fora, { titular: cnpjDeTeste() }), 'i-fora')], CREDIT: [cartao('k-g', 'i-g'), cartao('k-fora', 'i-fora')] },
      saldos: [saldo(propria), saldo(fora)], cartoes: FATURAS,
    })

    const b = await bancosOk(g)
    assert.deepEqual([ids(b.contas), b.contasDeOutroCnpj], [[propria], []])
    assert.deepEqual(saldosPedidos(), [propria])
    assert.deepEqual(idsDosCartoes((await cartoesOk(g)).cartoes), ['k-g'])
    assert.deepEqual(urlsAbertas(), [url(g)])
  })
}

test('fora do fluxo Cartões não traz cartão de outro titular', async () => {
  const g = await rede('g')
  instalar({ contas: { BANK: [conta(novoId('propria'), { titular: g.cnpj })], CREDIT: [cartao('k-g', 'cx-1')] }, cartoes: FATURAS })

  assert.deepEqual((await cartoesOk(g)).cartoesDeOutroTitular, [])
})

test('fora do fluxo o rótulo é o de hoje: número inteiro da conta e nome cru do cartão', async () => {
  const g = await rede('g')
  const propria = novoId('propria')
  instalar({ contas: { BANK: [conta(propria, { titular: g.cnpj })], CREDIT: [cartao('k-g', `cx-${propria}`, { name: 'Mastercard Exemplo Gold' })] }, saldos: [saldo(propria)], cartoes: FATURAS })

  const [conta1] = (await bancosOk(g)).contas
  assert.equal(conta1.numero, '987654321-0')
  const [cartao1] = (await cartoesOk(g)).cartoes
  assert.deepEqual({ nome: cartao1.nome, final: cartao1.final }, { nome: 'Mastercard Exemplo Gold', final: '4000' })
})

// ─── Erros ───────────────────────────────────────────────────────────────────

const FALHAS_DA_LISTA: { rotulo: string; cenario: CenarioMcpai; bancos: string; cartoes: string }[] = [
  { rotulo: 'sessão recusada', cenario: { initialize: { recusa: 'segredo-do-provedor' } }, bancos: 'Erro ao iniciar sessão com mcp.ai', cartoes: 'Erro ao iniciar sessão com mcp.ai' },
  { rotulo: 'lista recusada', cenario: { lista: { BANK: { recusa: 'segredo-do-provedor' } } }, bancos: 'Erro ao buscar contas no mcp.ai', cartoes: 'Não foi possível identificar as conexões do grupo' },
  { rotulo: 'lista sem conteúdo', cenario: { lista: { BANK: 'sem-conteudo' } }, bancos: 'Resposta inesperada do mcp.ai', cartoes: 'Não foi possível identificar as conexões do grupo' },
]
for (const { rotulo, cenario, bancos: fraseBancos, cartoes: fraseCartoes } of FALHAS_DA_LISTA) {
  test(`erro (${rotulo}): as frases de hoje, e a lista guardada do grupo não muda`, async () => {
    const g = await convertida('g')
    await linha(g, novoId('guardada'))
    const antes = await dasLinhas(g)
    instalar(cenario)

    assert.deepEqual(await bancos(g), { ok: false, erro: fraseBancos })
    assert.deepEqual(await cartoes(g), { ok: false, erro: fraseCartoes })
    assert.deepEqual(await dasLinhas(g), antes)
  })
}

test('URL própria gravada que não abre: a frase de hoje, sem cair na URL global', async () => {
  const g = await convertida('g')
  await db.execute(sql`update grupos set mcpai_endpoint_url = 'texto-que-nao-e-cifra' where id = ${g.grupoId}`)
  instalar({ contas: { BANK: [] } })

  for (const r of [await bancos(g), await cartoes(g)]) {
    assert.equal(r.ok, false)
    if (!r.ok) assert.match(r.erro, /não pôde ser aberta/)
  }
  assert.deepEqual(urlsAbertas(), [])
})

test('erro: o mcp.ai que não responde a tempo dá a frase de hoje, e a lista guardada não muda', async () => {
  const g = await convertida('g')
  await linha(g, novoId('guardada'))
  const antes = await dasLinhas(g)
  instalar({ demora: 'lista' })

  assert.deepEqual(await bancos(g), { ok: false, erro: 'O mcp.ai não respondeu a tempo. Tente recarregar a tela.' })
  assert.deepEqual(await dasLinhas(g), antes)
})

test('erro do banco ao conferir o titular: frase genérica na tela, sem SQL, titular nem id, e o log só leva o nome do erro', async () => {
  const g = await convertida('g')
  const [x, k] = [novoId('x'), 'k-1']
  const logs = [mock.method(console, 'log', () => {}), mock.method(console, 'error', () => {})]
  instalar({ contas: { BANK: [conta(x, { titular: cnpjDeTeste() })], CREDIT: [cartao(k, `cx-${x}`)] }, saldos: [saldo(x)], cartoes: FATURAS })
  falharTitular = true

  const resultados = [await bancos(g), await cartoes(g)]
  assert.deepEqual(resultados, [{ ok: false, erro: FRASE_DO_BANCO }, { ok: false, erro: FRASE_DO_BANCO }])
  const visto = JSON.stringify([resultados, logs.map(m => m.mock.calls.map(c => c.arguments))])
  for (const segredo of ['select "id"', '99887766000155', x, g.url!]) assert.equal(visto.includes(segredo), false, segredo)
})

// A decisão de ler por conta também é leitura do banco (liberação, conversão, URL própria), dentro do mesmo `try` que devolve a mensagem do erro à tela.
const FALHAS_DA_DECISAO: { rotulo: string; falhar: () => void }[] = [
  { rotulo: 'conversão do grupo', falhar: () => { falharConversao = true } },
  { rotulo: 'URL própria do grupo', falhar: () => { falharUrlPropria = true } },
]
for (const { rotulo, falhar } of FALHAS_DA_DECISAO) {
  test(`erro do banco ao decidir se o grupo lê por conta (${rotulo}): frase genérica na tela, sem SQL, titular nem URL, e o log só leva o nome do erro`, async () => {
    const g = await convertida('g')
    const x = novoId('x')
    const logs = [mock.method(console, 'log', () => {}), mock.method(console, 'error', () => {})]
    instalar({ contas: { BANK: [conta(x, { titular: cnpjDeTeste() })], CREDIT: [cartao('k-1', `cx-${x}`)] }, saldos: [saldo(x)], cartoes: FATURAS })
    falhar()

    const resultados = [await bancos(g), await cartoes(g)]
    assert.deepEqual(resultados, [{ ok: false, erro: FRASE_DO_BANCO }, { ok: false, erro: FRASE_DO_BANCO }])
    const visto = JSON.stringify([resultados, logs.map(m => m.mock.calls.map(c => c.arguments))])
    for (const segredo of ['select "id"', '99887766000155', x, g.url!]) assert.equal(visto.includes(segredo), false, segredo)
    assert.deepEqual(urlsAbertas(), [], 'sem decidir, o mcp.ai nem é chamado')
  })
}

// ─── Isolamento ──────────────────────────────────────────────────────────────

test('Conta B não vê dado de A: cada grupo lê só a própria URL e as próprias linhas guardadas', async () => {
  const a = await convertida('a')
  const b = await convertida('b')
  const c = await rede('c')
  const x = novoId('x')
  // A conta x aparece na URL dos dois grupos, mas só B a guardou, com titular de outra Rede (a C); A não tem linha dela.
  await linha(b, x, { titularDocumento: c.cnpj })
  const conexao: CenarioMcpai = { contas: { BANK: [conta(x)] }, saldos: [saldo(x)] }

  instalar(conexao)
  const deA = await bancosOk(a)
  assert.deepEqual(ids(deA.contasDeOutroCnpj), [x], 'a linha de B não esconde a conta de A')
  assert.deepEqual(urlsAbertas(), [a.url])
  falso?.restaurar()

  instalar(conexao)
  const deB = await bancosOk(b)
  assert.deepEqual([ids(deB.contas), ids(deB.contasDeOutroCnpj)], [[], []], 'a linha de B esconde a conta dela')
  assert.deepEqual(urlsAbertas(), [b.url])
  assert.equal(JSON.stringify([deA, deB]).includes(c.cnpj), false)
})

// ─── Título dos blocos à parte, na página ────────────────────────────────────

const TITULO_CONTAS = 'Contas de outro CNPJ (fora do total)'
const TITULO_CARTOES = 'Cartões de outro CNPJ'
const CPF_DO_SOCIO = '52998224725'

/** O HTML da página, com os blocos já carregados (a página espera o mcp.ai dentro do Suspense). */
async function htmlDaPagina(g: Grupo, pagina: () => Promise<ReactElement>) {
  cookieGrupo = g.grupoId
  usuarioDaPagina = { ...g.sessao, papeisExtras: [] }
  const { prelude } = await prerender(await pagina())
  return new Response(prelude).text()
}
/** O texto que a pessoa lê na página: o HTML sem as tags e sem os atributos. */
const textoDaPagina = async (g: Grupo, pagina: () => Promise<ReactElement>) => textoVisivel(await htmlDaPagina(g, pagina))
const bancosNaTela = (g: Grupo) => textoDaPagina(g, () => PaginaBancos())
const paginaDeCartoes = () => PaginaCartoes({ searchParams: Promise.resolve({}) })
const cartoesNaTela = (g: Grupo) => textoDaPagina(g, paginaDeCartoes)

test('página de Bancos, grupo no fluxo novo: o bloco à parte se chama "de outro CNPJ", mesmo com o card de um CPF', async () => {
  const g = await convertida('g')
  const [propria, fora, cpf] = [novoId('propria'), novoId('fora'), novoId('cpf')]
  instalar({ contas: { BANK: [conta(propria, { titular: g.cnpj }), conta(fora, { titular: cnpjDeTeste() }), conta(cpf, { titular: CPF_DO_SOCIO })] }, saldos: [saldo(propria), saldo(fora), saldo(cpf)] })

  const tela = await bancosNaTela(g)
  assert.equal(tela.includes(TITULO_CONTAS), true)
  assert.equal(tela.includes('CPF •••.982.247-••'), true)
  assert.equal(/outro titular/i.test(tela), false)
})

test('página de Bancos, fora do fluxo (chave antiga, grupo sem conversão): o mesmo título "de outro CNPJ", mesmo com o card de um CPF', async () => {
  const [fora, cpf] = [novoId('fora'), novoId('cpf')]
  const g = await rede('g', { ids: [`cx-${fora}`, `cx-${cpf}`] })
  await ligarLiberacao(db, CHAVE_ANTIGA, 'todos')
  instalar({ contas: { BANK: [conta(fora, { titular: cnpjDeTeste() }), conta(cpf, { titular: CPF_DO_SOCIO })] }, saldos: [saldo(fora), saldo(cpf)] })

  const tela = await bancosNaTela(g)
  assert.equal(tela.includes(TITULO_CONTAS), true)
  assert.equal(tela.includes('CPF •••.982.247-••'), true)
  assert.equal(/outro titular/i.test(tela), false)
})

test('página de Cartões: no fluxo novo o bloco à parte se chama "Cartões de outro CNPJ"; fora dele o bloco não existe', async () => {
  const contas = (g: Grupo) => ({ BANK: [naConexao(conta(novoId('c-g'), { titular: g.cnpj }), 'i-g'), naConexao(conta(novoId('c-fora'), { titular: cnpjDeTeste() }), 'i-fora')], CREDIT: [cartao('k-g', 'i-g'), cartao('k-fora', 'i-fora')] })

  const dentro = await convertida('g')
  instalar({ contas: contas(dentro), cartoes: FATURAS })
  const telaDentro = await cartoesNaTela(dentro)
  assert.equal(telaDentro.includes(TITULO_CARTOES), true)
  assert.equal(/outro titular/i.test(telaDentro), false)
  // O cartão de outro titular também vai para o grupo "Outro CNPJ" do seletor; só o HTML cru traz o atributo.
  assert.equal((await htmlDaPagina(dentro, paginaDeCartoes)).includes('<optgroup label="Outro CNPJ">'), true)
  falso?.restaurar()

  const fora = await rede('g')
  instalar({ contas: contas(fora), cartoes: FATURAS })
  const telaFora = await cartoesNaTela(fora)
  assert.equal(telaFora.includes('Banco A'), true, 'o cartão do grupo aparece')
  assert.equal(telaFora.includes('de outro'), false)
})
