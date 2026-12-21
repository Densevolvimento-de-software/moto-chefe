// Teste de banco: a rota que converte o Open Finance de um grupo para as respostas por conta (#634, PR4b). Fronteira simulada: a sessão
// e o mcp.ai (fetch falso). Papel, origem, Liberação gradual por grupo, credencial própria, configuração de hoje, travas e gravação
// rodam no Postgres descartável. A prova de "o mesmo de hoje" compara o PIX e as Despesas que o sync lê com o que a conversão grava.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import type { Pool } from 'pg'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, desmarcarGrupoDaLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const PREFIXO = 'OFCONV'
const CHAVE = 'open_finance_por_conta'
const CHAVE_DESPESA = 'despesas_conta_outro_cnpj'
const GLOBAL = 'https://mcp.invalido.test/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL
// Meia-noite de Brasília de 01/09/2026; o período do sync pega as saídas de 31/08 e de 02/09.
const INICIO = '2026-09-01T03:00:00.000Z'
const PERIODO = { inicio: new Date('2026-08-01T03:00:00.000Z'), fim: new Date('2026-09-30T02:59:59.000Z') }
const MESMO_SITE = { origin: 'http://localhost' }
const OUTRO_SITE = { origin: 'https://atacante.invalido.test' }
const FRASE_FALHOU = 'Não deu para ler agora. Nada mudou. Tente de novo.'

let sessao: Record<string, unknown> | null = null
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => { if (!sessao) throw new Error('sem sessão'); return sessao } } }),
]

let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let cifrar: typeof import('@/lib/cripto')['cifrar']
let mcpai: typeof import('@/lib/mcpai')
let POST: typeof import('./route')['POST']
let soltarTrava: () => Promise<void>
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  ;({ cifrar } = await import('@/lib/cripto'))
  mcpai = await import('@/lib/mcpai')
  ;({ POST } = await import('./route'))
  soltarTrava = await travarChaveDeTeste()
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `admin ${randomUUID()}`, cnpj: cnpjDeTeste() })
  contaIds.push(base.contaId)
  geral = { ...sessaoDe(base, 'admin_geral', await semearUsuario(db, base, { papel: 'admin_geral', semLoja: true })), lojaId: null, contaId: null }
})

const contaIds: string[] = []
// Quem responde e confere fica gravado como usuário: precisa existir (respondido_por e conferido_por têm chave estrangeira).
let geral: ReturnType<typeof sessaoDe>
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
let urlsChamadas: string[] = []
let logs: ReturnType<typeof mock.method>[] = []
beforeEach(() => {
  sessao = null
  urlsChamadas = []
  logs = [mock.method(console, 'error', () => {}), mock.method(console, 'log', () => {}), mock.method(console, 'warn', () => {})]
})
afterEach(async () => {
  falso?.restaurar()
  falso = undefined
  mock.restoreAll()
  delete process.env.MCPAI_ENDPOINT_URL
  await desligarLiberacao(db, CHAVE, CHAVE_DESPESA)
})
after(async () => {
  for (const m of mocks) m.restore()
  if (envOriginal !== undefined) process.env.MCPAI_ENDPOINT_URL = envOriginal
  if (contaIds.length > 0) {
    const gruposDasContas = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
    // O log e as linhas de Despesas apontam para o grupo sem cascata.
    for (const tabela of ['log_acoes', 'open_finance_contas_despesa']) await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in ${gruposDasContas}`)
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Cada teste usa ids de conta do mcp.ai só dele: as travas de PIX e Despesas são globais entre grupos e entre Contas.
const novoId = (rotulo: string) => `${rotulo}-${randomUUID()}`
const URL_DE = (rotulo: string) => `https://mcp.invalido.test/mcp/segredo-ficticio-${rotulo}`
type Rede = Base & { cnpj: string }

/** Um grupo com a URL própria cifrada na linha dele, os ids do Editar grupo e, se pedido, o custo do PIX. `naRedeDe` o põe na Rede de outro grupo. */
async function grupo(rotulo: string, o: { url?: string | null; ids?: string[]; custo?: string; naRedeDe?: Rede } = {}): Promise<Rede> {
  const cnpj = cnpjDeTeste()
  const nome = `${rotulo} ${randomUUID()}`
  let base: Base
  if (o.naRedeDe) {
    base = { ...o.naRedeDe, nome, ...(await semearGrupo(db, o.naRedeDe.contaId, { prefixo: PREFIXO, nome, cnpj })) }
  } else {
    base = await semearContaBase(db, { prefixo: PREFIXO, nome, cnpj })
    contaIds.push(base.contaId)
  }
  const url = o.url === undefined ? URL_DE(rotulo) : o.url
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${url ? cifrar(url) : null}, mcpai_contas_pix_ids = ${sql.param(o.ids ?? [])}::text[] where id = ${base.grupoId}`)
  if (o.custo) await db.execute(sql`insert into configuracao_taxas (grupo_id, custo_pix_taxa) values (${base.grupoId}, ${o.custo}::numeric)`)
  return { ...base, cnpj }
}
const linhaDeDespesa = (grupoId: string, banco: string, contaId: string | null, inicio: string | null) =>
  db.execute(sql`insert into open_finance_contas_despesa (grupo_id, banco, conta_id, inicio_em) values (${grupoId}, ${banco}, ${contaId}, ${inicio}::timestamptz)`)

const conta = (id: string, o: { titular?: string; bank?: string; subtype?: string; item?: string } = {}) =>
  ({ id, item_id: o.item ?? 'cx-secreta', subtype: o.subtype ?? 'CHECKING_ACCOUNT', bank: o.bank ?? 'Banco A', number: '987654321-0', taxNumber: o.titular })
const cartao = (id: string) => ({ account_id: id, item_id: 'cx-secreta', subtype: 'CREDIT_CARD', bank: 'Banco A', number: '4000' })
const extrato = (id: string) => [
  { id: `pix-${id}`, date: '2026-09-02T12:00:00.000Z', amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'recebido' },
  { id: `antes-${id}`, date: '2026-08-31T12:00:00.000Z', amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'saiu' },
  { id: `depois-${id}`, date: '2026-09-02T12:00:00.000Z', amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'saiu' },
]

// `aoPrimeiraChamada` roda uma vez, antes de o mcp.ai falso responder: é onde o teste mexe no banco "enquanto a URL é lida".
function instalar(cenario: CenarioMcpai, aoPrimeiraChamada?: () => Promise<unknown>) {
  falso = instalarMcpaiFalso(cenario)
  const doFalso = globalThis.fetch
  let gancho = aoPrimeiraChamada
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    urlsChamadas.push(String(alvo))
    if (gancho) { const g = gancho; gancho = undefined; await g() }
    return doFalso(alvo, req)
  }) as typeof fetch
  return falso
}
const instalarContas = (bancarias: ReturnType<typeof conta>[], cartoes: ReturnType<typeof cartao>[] = []) =>
  instalar({ contas: { BANK: bancarias, CREDIT: cartoes }, extratos: Object.fromEntries(bancarias.map(c => [c.id, extrato(c.id)])) })

async function chamar(corpo: unknown, cabecalhos: Record<string, string> = MESMO_SITE) {
  const r = await POST(new NextRequest('http://localhost/api/admin/open-finance/conversao', { method: 'POST', headers: cabecalhos, body: typeof corpo === 'string' ? corpo : JSON.stringify(corpo) }))
  return { status: r.status, corpo: await r.json() }
}
const textoDosLogs = () => JSON.stringify(logs.map(m => m.mock.calls.map(c => c.arguments)))

const linhas = (grupoId: string) => execRows(sql`select conta_mcpai, tipo, pix, despesa, despesa_desde::text as despesa_desde, pix_custo_taxa::text as custo, legado_pix, legado_despesa,
  respondido_em is not null as respondida, respondido_por, ausente_desde from open_finance_contas where grupo_id = ${grupoId} order by conta_mcpai`)
const marcador = (grupoId: string) => execRows(sql`select conferencia, conferido_por from open_finance_conversoes where grupo_id = ${grupoId}`)
const logsDaConversao = (grupoId: string) => execRows(sql`select usuario_id, conta_id, detalhe from log_acoes where grupo_id = ${grupoId} and tipo = 'opcao_grupo_alterada'`)
// Tudo o que uma recusa não pode mexer: a lista, as respostas, o marcador e o log.
async function estadoDe(g: Pick<Base, 'grupoId'>) {
  return { linhas: await execRows(sql`select * from open_finance_contas where grupo_id = ${g.grupoId} order by conta_mcpai`), marcador: await marcador(g.grupoId), log: await logsDaConversao(g.grupoId) }
}
async function guardarResposta(base: Base, contaMcpai: string, o: { pix?: boolean; despesa?: boolean; titular?: string } = {}) {
  await db.execute(sql`insert into open_finance_contas (conta_id, grupo_id, conta_mcpai, banco, tipo, final, titular_documento, vista_em, pix, despesa, respondido_em)
    values (${base.contaId}, ${base.grupoId}, ${contaMcpai}, 'Banco Guardado', 'corrente', '1111', ${o.titular ?? null}, '2026-12-01T12:00:00Z'::timestamptz,
      ${!!o.pix}, ${!!o.despesa}, ${o.pix || o.despesa ? sql`'2026-12-02T12:00:00Z'::timestamptz` : null})`)
}

// O que o sync de hoje lê do grupo, conta a conta: quem entra no PIX e quem entra em Despesas (e a partir de quando).
async function syncDeHoje(g: Rede) {
  const pix = await mcpai.buscarPixRecebidos(PERIODO.inicio, PERIODO.fim, { id: g.grupoId, cnpj: g.cnpj })
  const { contasLiberadasDespesa } = await import('@/lib/queries/despesa-contas-liberadas')
  const { linhasEmVigor } = await import('@/lib/despesa-contas-liberadas')
  const saidas = await mcpai.buscarSaidasOpenFinance(PERIODO.inicio, PERIODO.fim, { id: g.grupoId, cnpj: g.cnpj }, linhasEmVigor(await contasLiberadasDespesa(g.grupoId), true))
  assert.ok(pix.ok && saidas.ok)
  const contasDe = (ids: string[], prefixo: string) => [...new Set(ids.filter(i => i.startsWith(prefixo)).map(i => i.slice(prefixo.length)))].sort()
  return {
    pix: contasDe(pix.transacoes.map(t => t.transacaoId), 'pix-'),
    despesas: contasDe(saidas.transacoes.map(t => t.transacaoId), 'depois-'),
    despesasAntesDoInicio: contasDe(saidas.transacoes.map(t => t.transacaoId), 'antes-'),
  }
}

const geralLiga = async (...gruposLigados: Pick<Base, 'grupoId'>[]) => {
  sessao = geral
  await ligarLiberacao(db, CHAVE, 'escolhidos', gruposLigados.map(g => g.grupoId))
}

test('a conversão grava o mesmo PIX e as mesmas Despesas que o sync lê hoje, e só as respostas: E24', async () => {
  const idPorConta = novoId('c-outro-id')
  const [daConta, doBancoC, poupanca, solta, noCartao] = [novoId('c-cnpj'), novoId('c-cnpj-b'), novoId('c-poupanca'), novoId('c-solta'), novoId('c-cartao')]
  const g = await grupo('hoje', { ids: [idPorConta], custo: '0.0025' })
  const outro = cnpjDeTeste()
  await linhaDeDespesa(g.grupoId, 'Banco A', null, null)
  await linhaDeDespesa(g.grupoId, 'Banco B', idPorConta, INICIO)
  await geralLiga(g)
  await ligarLiberacao(db, CHAVE_DESPESA, 'escolhidos', [g.grupoId])
  instalarContas([
    conta(daConta, { titular: g.cnpj }), conta(doBancoC, { titular: g.cnpj, bank: 'Banco C' }), conta(poupanca, { titular: g.cnpj, subtype: 'SAVINGS_ACCOUNT' }),
    conta(idPorConta, { titular: outro, bank: 'Banco B' }), conta(solta, { titular: outro, bank: 'Banco B' }),
  ], [cartao(noCartao)])
  const hoje = await syncDeHoje(g)
  // O ponto de partida: o sync lê hoje 3 contas no PIX e 2 em Despesas, uma delas só do dia 1º em diante.
  assert.deepEqual(hoje.pix, [daConta, doBancoC, idPorConta].sort())
  assert.deepEqual(hoje.despesas, [daConta, idPorConta].sort())
  assert.deepEqual(hoje.despesasAntesDoInicio, [daConta])
  urlsChamadas = []

  const r = await chamar({ grupoId: g.grupoId })

  const contagens = { contas: 4, pix: 3, despesa: 2, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }
  assert.deepEqual(r, { status: 200, corpo: { ok: true, situacao: 'convertido', contagens } })
  const l = new Map((await linhas(g.grupoId)).map(x => [x.conta_mcpai as string, x]))
  assert.equal(l.size, 6, 'a lista inteira foi guardada: 4 correntes, a poupança e o cartão')
  assert.deepEqual([...l.values()].filter(x => x.pix).map(x => x.conta_mcpai).sort(), hoje.pix)
  assert.deepEqual([...l.values()].filter(x => x.despesa).map(x => x.conta_mcpai).sort(), hoje.despesas)
  assert.equal(l.get(daConta)!.despesa_desde, null, 'a linha por banco vale desde o começo')
  assert.equal(l.get(idPorConta)!.despesa_desde, '2026-09-01', 'o dia de início é o de Brasília')
  assert.deepEqual([daConta, doBancoC, idPorConta].map(id => l.get(id)!.custo), ['0.002500', '0.002500', '0.002500'], 'o custo do grupo vai nas contas do PIX')
  assert.deepEqual([l.get(solta)!.pix, l.get(solta)!.despesa, l.get(solta)!.respondida], [false, false, true], 'a corrente que hoje fica fora responde Não')
  for (const id of [poupanca, noCartao]) assert.deepEqual([l.get(id)!.respondida, l.get(id)!.pix, l.get(id)!.despesa], [false, false, false], 'poupança e cartão não têm pergunta')
  assert.ok([...l.values()].every(x => !x.legado_pix && !x.legado_despesa))
  assert.ok([daConta, doBancoC, idPorConta, solta].every(id => l.get(id)!.respondido_por === geral.id))
  assert.deepEqual(await marcador(g.grupoId), [{ conferencia: contagens, conferido_por: geral.id }])
  assert.deepEqual((await logsDaConversao(g.grupoId)).map(x => [x.usuario_id, x.conta_id, x.detalhe]), [[geral.id, g.contaId, { opcao: 'open_finance_conversao', ...contagens }]])
  assert.ok(urlsChamadas.length > 0 && urlsChamadas.every(u => u === URL_DE('hoje')), 'leu só com a URL do grupo')
  // O sync de hoje segue igual depois de converter: os leitores ainda não leem as respostas (E22).
  assert.deepEqual(await syncDeHoje(g), hoje)
  const visivel = JSON.stringify(r) + textoDosLogs() + JSON.stringify(await logsDaConversao(g.grupoId))
  for (const segredo of [daConta, idPorConta, 'cx-secreta', '987654321', 'segredo-ficticio', g.cnpj, outro]) assert.ok(!visivel.includes(segredo), segredo)
})

test('E23: conta de titular de loja de outra Rede liberada hoje por id recusa a conversão, e nada grava (nem a lista)', async () => {
  const idDeOutraRede = novoId('c-de-outra-rede')
  const g = await grupo('a', { ids: [idDeOutraRede] })
  const b = await grupo('b')
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj }), conta(idDeOutraRede, { titular: b.cnpj })])
  const antes = await estadoDe(g)

  const r = await chamar({ grupoId: g.grupoId })

  assert.deepEqual(r, { status: 409, corpo: { ok: false, situacao: 'recusada', motivos: ['titular_de_outra_rede'], contagens: { contas: 1, pix: 1, despesa: 0, sobrasPix: 0, sobrasDespesa: 0, outraRede: 1, simEmOutroGrupo: 0, divergentes: 0 } } })
  assert.deepEqual(await estadoDe(g), antes)
  assert.deepEqual((await estadoDe(g)).linhas, [])
  assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes(idDeOutraRede))
})

test('sobra: id do Editar grupo que não acha conta na URL recusa a conversão, e nada grava', async () => {
  const g = await grupo('a', { ids: [novoId('id-velho')] })
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj })])

  const r = await chamar({ grupoId: g.grupoId })

  assert.deepEqual([r.status, r.corpo.motivos, r.corpo.contagens.sobrasPix], [409, ['sobra'], 1])
  assert.deepEqual((await estadoDe(g)).linhas, [])
})

test('E21: mcp.ai que estoura o tempo, recusa com a URL no texto ou devolve HTTP 500, e a resposta sem conta que sirva: nada grava e a lista guardada fica como estava', async () => {
  const g = await grupo('a')
  await geralLiga(g)
  const guardada = novoId('guardada')
  await guardarResposta(g, guardada)
  const antes = await estadoDe(g)
  const estourou = async () => { throw new DOMException(`estourou ${URL_DE('a')}`, 'TimeoutError') }
  const falhas: [CenarioMcpai, (() => Promise<unknown>)?][] = [
    [{}, estourou],
    [{ lista: { BANK: { recusa: `falhou em ${URL_DE('a')}` } } }],
    [{ lista: { BANK: { http: 500 } } }],
    [{ initialize: { http: 500 } }],
  ]
  for (const [cenario, gancho] of falhas) {
    instalar(cenario, gancho)
    const r = await chamar({ grupoId: g.grupoId })
    falso?.restaurar()
    assert.deepEqual(r, { status: 502, corpo: { ok: false, situacao: 'falhou', erro: FRASE_FALHOU } }, JSON.stringify(cenario))
    assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes('segredo-ficticio'), JSON.stringify(cenario))
    assert.deepEqual(await estadoDe(g), antes, JSON.stringify(cenario))
  }
  assert.ok(textoDosLogs().includes('TimeoutError'), 'o log leva só o nome do tipo do erro')

  // Resposta que o mcp.ai deu, mas que não serve: sem conta bancária, ou conta sem id. Recusa pelo motivo, e nada grava.
  for (const [contas, motivo] of [[[], 'sem_contas'], [[conta('')], 'leitura_invalida']] as const) {
    instalar({ contas: { BANK: [...contas], CREDIT: [] } })
    const r = await chamar({ grupoId: g.grupoId })
    falso?.restaurar()
    assert.deepEqual([r.status, r.corpo.situacao, r.corpo.motivos], [409, 'recusada', [motivo]], motivo)
    assert.deepEqual(await estadoDe(g), antes, motivo)
  }
})

// Um defeito no banco que muda a linha ao gravar a resposta (a primeira do grupo): só a releitura depois de gravar o pega.
async function convertendoComDefeitoNoBanco(g: Base, atribuicao: string) {
  const funcao = `defeito_${randomUUID().replace(/-/g, '')}`
  await db.execute(sql.raw(`create function ${funcao}() returns trigger language plpgsql as $f$
    begin if old.respondido_em is null and new.grupo_id = '${g.grupoId}' then ${atribuicao}; end if; return new; end $f$`))
  await db.execute(sql.raw(`create trigger ${funcao} before update on open_finance_contas for each row execute function ${funcao}()`))
  try {
    return await chamar({ grupoId: g.grupoId })
  } finally {
    await db.execute(sql.raw(`drop trigger ${funcao} on open_finance_contas`))
    await db.execute(sql.raw(`drop function ${funcao}()`))
  }
}

test('o banco recusa depois das respostas gravadas (a releitura diverge): a conversão inteira desfaz, inclusive a lista', async () => {
  const g = await grupo('a')
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj })])
  const antes = await estadoDe(g)

  const r = await convertendoComDefeitoNoBanco(g, 'new.pix := false')

  assert.deepEqual([r.status, r.corpo.situacao, r.corpo.motivos, r.corpo.contagens.divergentes], [409, 'recusada', ['diverge'], 1])
  assert.deepEqual(await estadoDe(g), antes)
})

test('o banco grava outro custo do PIX que o do grupo: a releitura diverge e a conversão inteira desfaz', async () => {
  const g = await grupo('a', { custo: '0.0025' })
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj })])
  const antes = await estadoDe(g)

  const r = await convertendoComDefeitoNoBanco(g, 'new.pix_custo_taxa := 0.05')

  assert.deepEqual([r.status, r.corpo.situacao, r.corpo.motivos, r.corpo.contagens.divergentes], [409, 'recusada', ['diverge'], 1])
  assert.deepEqual(await estadoDe(g), antes)
})

test('K1: o titular guardado vale quando a leitura nova o omite: conta de outra Rede liberada por id recusa (P3), e nada grava', async () => {
  const idDeOutraRede = novoId('c-de-outra-rede')
  const g = await grupo('a', { ids: [idDeOutraRede] })
  const b = await grupo('b')
  await geralLiga(g)
  // A leitura anterior guardou o titular (CNPJ de loja de outra Rede); o banco, agora, não informa titular nenhum.
  await guardarResposta(g, idDeOutraRede, { titular: b.cnpj })
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj }), conta(idDeOutraRede, { bank: 'Banco B' })])
  const antes = await estadoDe(g)

  const r = await chamar({ grupoId: g.grupoId })

  assert.deepEqual([r.status, r.corpo.situacao, r.corpo.motivos, r.corpo.contagens.outraRede], [409, 'recusada', ['titular_de_outra_rede'], 1])
  assert.deepEqual(await estadoDe(g), antes)
  assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes(idDeOutraRede))
})

test('K1: o banco grava titular de outra Rede ao gravar a resposta: a releitura diverge e a conversão inteira desfaz', async () => {
  const g = await grupo('a')
  const b = await grupo('b')
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj })])
  const antes = await estadoDe(g)

  const r = await convertendoComDefeitoNoBanco(g, `new.titular_documento := '${b.cnpj}'`)

  assert.deepEqual([r.status, r.corpo.situacao, r.corpo.motivos, r.corpo.contagens.divergentes], [409, 'recusada', ['diverge'], 1])
  assert.deepEqual(await estadoDe(g), antes)
})

test('conta em "Sim" em outro grupo da mesma Rede recusa a conversão do segundo, e nada grava (o legado fica para o 4b-2)', async () => {
  const compartilhada = novoId('c-compartilhada')
  const a = await grupo('a')
  const b = await grupo('b', { ids: [compartilhada], naRedeDe: a })
  await geralLiga(a, b)
  instalarContas([conta(compartilhada, { titular: a.cnpj })])
  assert.equal((await chamar({ grupoId: a.grupoId })).status, 200)
  const doA = await estadoDe(a)

  const r = await chamar({ grupoId: b.grupoId })

  assert.deepEqual([r.status, r.corpo.motivos], [409, ['sim_em_outro_grupo']])
  assert.deepEqual((await estadoDe(b)).linhas, [])
  assert.deepEqual(await estadoDe(a), doA)
})

test('duas URLs da mesma Rede com as mesmas contas: os dois grupos convertem, cada um com "Sim" só na conta do próprio CNPJ', async () => {
  const [contaDeA, contaDeB] = [novoId('c-cnpj-a'), novoId('c-cnpj-b')]
  const a = await grupo('a')
  const b = await grupo('b', { naRedeDe: a })
  await geralLiga(a, b)
  // As duas URLs trazem as mesmas contas, com o mesmo id e o mesmo titular (como o par real de grupos da mesma Rede).
  instalarContas([conta(contaDeA, { titular: a.cnpj }), conta(contaDeB, { titular: b.cnpj })])
  const simDe = async (g: Rede) => (await linhas(g.grupoId)).filter(x => x.pix).map(x => x.conta_mcpai)

  const doA = await chamar({ grupoId: a.grupoId })
  const doB = await chamar({ grupoId: b.grupoId })

  assert.deepEqual([doA.status, doA.corpo.situacao, doB.status, doB.corpo.situacao], [200, 'convertido', 200, 'convertido'], JSON.stringify([doA.corpo, doB.corpo]))
  assert.equal(doB.corpo.contagens.simEmOutroGrupo, 0)
  assert.deepEqual([await simDe(a), await simDe(b)], [[contaDeA], [contaDeB]])
  for (const g of [a, b]) {
    const l = await linhas(g.grupoId)
    assert.deepEqual(l.map(x => [x.respondida, x.despesa, x.legado_pix, x.legado_despesa]), [[true, false, false, false], [true, false, false, false]])
    assert.equal((await marcador(g.grupoId)).length, 1)
  }
  assert.deepEqual([...new Set(urlsChamadas)].sort(), [URL_DE('a'), URL_DE('b')], 'cada grupo leu a URL própria')
})

test('P7: conta em "Sim" em grupo de outra Conta recusa a conversão, e nada grava nas duas Contas', async () => {
  const daOutra = novoId('c-da-outra-conta')
  const a = await grupo('a')
  const b = await grupo('b')
  await guardarResposta(b, daOutra, { pix: true })
  await geralLiga(a, b)
  instalarContas([conta(daOutra, { titular: a.cnpj })])
  const doB = await estadoDe(b)

  const r = await chamar({ grupoId: a.grupoId })

  assert.deepEqual([r.status, r.corpo.motivos, r.corpo.contagens.simEmOutroGrupo], [409, ['sim_em_outro_grupo'], 1])
  assert.deepEqual((await estadoDe(a)).linhas, [])
  assert.deepEqual(await estadoDe(b), doB)
  assert.ok(!(JSON.stringify(r) + textoDosLogs()).includes(daOutra))
})

test('E19: sem URL própria (só a global no ambiente), inativo, custo acima de 10% e já convertido recusam antes de abrir o mcp.ai, e nada muda', async () => {
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  const semUrl = await grupo('sem-url', { url: null })
  const inativo = await grupo('inativo')
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const caro = await grupo('caro', { custo: '0.1001' })
  const convertido = await grupo('convertido')
  await geralLiga(semUrl, inativo, caro, convertido)
  instalarContas([conta(novoId('c-cnpj'), { titular: convertido.cnpj })])
  assert.equal((await chamar({ grupoId: convertido.grupoId })).status, 200)
  const abertasAntes = urlsChamadas.length
  const antes = await estadoDe(convertido)

  const casos: [Rede, string][] = [[semUrl, 'sem_url_propria'], [inativo, 'grupo_inativo'], [caro, 'custo_acima_do_teto'], [convertido, 'ja_convertido']]
  for (const [g, motivo] of casos) {
    const r = await chamar({ grupoId: g.grupoId })
    assert.deepEqual([r.status, r.corpo.situacao, r.corpo.motivos], [409, 'recusada', [motivo]], motivo)
    if (g !== convertido) assert.deepEqual((await estadoDe(g)).linhas, [], motivo)
  }
  assert.equal(urlsChamadas.length, abertasAntes, 'nenhuma chamada ao mcp.ai nas recusas')
  assert.deepEqual(await estadoDe(convertido), antes, 'converter de novo não mexe em nada')
})

test('E17: duas conversões do mesmo grupo ao mesmo tempo: uma grava e a outra recebe "já convertido"', async () => {
  const g = await grupo('a')
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj }), conta(novoId('c-cnpj-2'), { titular: g.cnpj })])

  const [primeira, segunda] = await Promise.all([chamar({ grupoId: g.grupoId }), chamar({ grupoId: g.grupoId })])

  assert.deepEqual([primeira.status, segunda.status].sort(), [200, 409])
  const recusada = [primeira, segunda].find(r => r.status === 409)!
  assert.deepEqual(recusada.corpo, { ok: false, situacao: 'recusada', motivos: ['ja_convertido'], contagens: null })
  assert.equal((await marcador(g.grupoId)).length, 1)
  assert.equal((await logsDaConversao(g.grupoId)).length, 1)
  assert.equal((await linhas(g.grupoId)).filter(l => l.pix).length, 2)
})

test('E18: outra leitura mais nova, ou a URL trocada, durante a conversão: a leitura é descartada e nada grava', async () => {
  for (const [rotulo, mudarNoMeio] of [
    ['leitura mais nova', (g: Rede) => db.execute(sql`insert into open_finance_contas (conta_id, grupo_id, conta_mcpai, banco, tipo, vista_em)
      values (${g.contaId}, ${g.grupoId}, ${novoId('mais-nova')}, 'Banco Novo', 'corrente', now() + interval '1 hour')`)],
    ['URL trocada', (g: Rede) => db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(URL_DE('trocada'))} where id = ${g.grupoId}`)],
  ] as const) {
    const g = await grupo('a')
    await geralLiga(g)
    instalar({ contas: { BANK: [conta(novoId('c-cnpj'), { titular: g.cnpj })] } }, () => mudarNoMeio(g))

    const r = await chamar({ grupoId: g.grupoId })
    falso?.restaurar()

    assert.deepEqual(r, { status: 409, corpo: { ok: false, situacao: 'descartada' } }, rotulo)
    const depois = await estadoDe(g)
    assert.deepEqual([depois.marcador, depois.log], [[], []], rotulo)
    assert.ok(depois.linhas.every(l => l.respondido_em === null), rotulo)
    // A lista da conversão não entrou: só sobra a linha que o próprio teste pôs no meio da leitura.
    assert.equal(depois.linhas.length, rotulo === 'leitura mais nova' ? 1 : 0, rotulo)
  }
})

test('E20: cada papel que não é admin_geral, das Contas A e B, recebe a mesma recusa para id real, inexistente e inválido; sem sessão, 401; de outro site, 403', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await ligarLiberacao(db, CHAVE, 'todos')
  instalarContas([conta(novoId('c-cnpj'), { titular: a.cnpj })])
  const antes = [await estadoDe(a), await estadoDe(b)]

  assert.deepEqual(await chamar({ grupoId: a.grupoId }), { status: 401, corpo: { error: 'Sessão expirada' } })
  for (const base of [a, b]) {
    for (const papel of ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']) {
      sessao = sessaoDe(base, papel, randomUUID())
      for (const grupoId of [a.grupoId, b.grupoId, randomUUID(), 'nao-e-um-uuid']) {
        assert.deepEqual(await chamar({ grupoId }), { status: 403, corpo: { error: 'Acesso restrito ao Admin Geral' } }, `${papel} ${grupoId}`)
      }
    }
  }
  sessao = geral
  for (const cabecalhos of [OUTRO_SITE, { origin: 'null' }]) {
    for (const grupoId of [a.grupoId, randomUUID()]) {
      assert.deepEqual(await chamar({ grupoId }, cabecalhos), { status: 403, corpo: { error: 'Sem permissão' } }, `${cabecalhos.origin} ${grupoId}`)
    }
  }
  for (const corpo of [{ grupoId: 'x' }, { grupoId: randomUUID() }, { grupoId: 42 }, {}, 'isto não é json']) {
    assert.deepEqual(await chamar(corpo), { status: 404, corpo: { error: 'Grupo não encontrado' } }, JSON.stringify(corpo))
  }
  assert.deepEqual(falso!.chamadas, [])
  assert.deepEqual([await estadoDe(a), await estadoDe(b)], antes)
})

test('E21: campos a mais no pedido (Conta, respostas, legado, conferência, URL) são ignorados: a Rede, a URL e as respostas saem do banco', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  await geralLiga(a)
  const doGrupo = novoId('c-cnpj')
  instalarContas([conta(doGrupo, { titular: a.cnpj })])

  const r = await chamar({
    grupoId: a.grupoId, contaId: b.contaId, grupo_id: b.grupoId, url: 'https://mcp.invalido.test/mcp/outra', legadoPix: true, legadoDespesa: true,
    respostas: [{ contaMcpai: doGrupo, pix: false, despesa: true }], conferencia: { contas: 99 }, conferidoPor: randomUUID(),
  })

  assert.deepEqual([r.status, r.corpo.contagens.contas, r.corpo.contagens.pix], [200, 1, 1])
  assert.deepEqual((await linhas(a.grupoId)).map(l => [l.conta_mcpai, l.pix, l.despesa, l.legado_pix, l.legado_despesa, l.respondido_por]), [[doGrupo, true, false, false, false, geral.id]])
  assert.deepEqual((await marcador(a.grupoId)).map(m => m.conferencia.contas), [1])
  assert.deepEqual([(await estadoDe(b)).linhas, (await estadoDe(b)).marcador], [[], []])
  assert.ok(urlsChamadas.every(u => u === URL_DE('a')))
})

test('E22: chave desligada, ou ligada só para outro grupo, antes e depois da conversão: 403 sem chamar o mcp.ai, e o sync de hoje segue igual', async () => {
  const a = await grupo('a')
  const b = await grupo('b')
  sessao = geral
  const doGrupo = novoId('c-cnpj')
  instalarContas([conta(doGrupo, { titular: a.cnpj })])
  const desligada = { status: 403, corpo: { error: 'Esta função não está disponível' } }
  const hoje = await syncDeHoje(a)
  urlsChamadas = []

  assert.deepEqual(await chamar({ grupoId: a.grupoId }), desligada)
  await ligarLiberacao(db, CHAVE, 'escolhidos', [b.grupoId])
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), desligada, 'ligada só para o grupo b')
  assert.deepEqual([urlsChamadas.length, (await estadoDe(a)).linhas.length], [0, 0])

  await ligarLiberacao(db, CHAVE, 'escolhidos', [a.grupoId, b.grupoId])
  assert.equal((await chamar({ grupoId: a.grupoId })).status, 200)
  await desligarLiberacao(db, CHAVE)
  urlsChamadas = []
  assert.deepEqual(await chamar({ grupoId: a.grupoId }), desligada)
  assert.equal(urlsChamadas.length, 0)
  assert.deepEqual(await syncDeHoje(a), hoje)
  assert.deepEqual(hoje.pix, [doGrupo])
})

test('K2: Liberação desligada, ou tirada do grupo, enquanto o mcp.ai é lido: a conversão recusa com a frase da rota, e nada grava', async () => {
  for (const [rotulo, mudarNoMeio] of [
    ['chave desligada', () => desligarLiberacao(db, CHAVE)],
    ['grupo tirado da lista', (g: Rede) => desmarcarGrupoDaLiberacao(db, CHAVE, g.grupoId)],
  ] as const) {
    const g = await grupo('a')
    await geralLiga(g)
    instalar({ contas: { BANK: [conta(novoId('c-cnpj'), { titular: g.cnpj })] } }, () => mudarNoMeio(g))
    const antes = await estadoDe(g)

    const r = await chamar({ grupoId: g.grupoId })
    falso?.restaurar()

    assert.deepEqual(r, { status: 403, corpo: { error: 'Esta função não está disponível' } }, rotulo)
    assert.deepEqual(await estadoDe(g), antes, rotulo)
  }
})

test('o mcp.ai é lido fora da transação: enquanto a URL responde, o grupo não está trancado', async () => {
  const g = await grupo('a')
  await geralLiga(g)
  let trancado = false
  // `nowait` falha na hora se a conversão já tiver aberto a transação e trancado o grupo.
  const tentarTrancar = () => db.transaction(tx => tx.execute(sql`select 1 from grupos where id = ${g.grupoId} for no key update nowait`)).catch(() => { trancado = true })
  instalar({ contas: { BANK: [conta(novoId('c-cnpj'), { titular: g.cnpj })] } }, tentarTrancar)

  assert.equal((await chamar({ grupoId: g.grupoId })).status, 200)

  assert.equal(trancado, false)
})

test('dentro da transação a conversão usa só a conexão dela: com o resto do pool ocupado, ainda converte', async () => {
  const g = await grupo('a', { custo: '0.0025' })
  await geralLiga(g)
  instalarContas([conta(novoId('c-cnpj'), { titular: g.cnpj })])
  // Ocupa todas as conexões livres do pool (`max` de src/lib/db/index.ts) menos uma: a da própria transação. Leitura por `db` lá
  // dentro esperaria outra. A trava da chave de teste já segura uma conexão desde o `before`.
  const pool = (globalThis as { __pgPool?: Pool }).__pgPool!
  const livres = pool.options.max! - (pool.totalCount - pool.idleCount)
  const ocupadas = await Promise.all(Array.from({ length: livres - 1 }, () => pool.connect()))
  let r
  try {
    r = await chamar({ grupoId: g.grupoId })
  } finally {
    for (const c of ocupadas) c.release()
  }
  assert.deepEqual([r.status, r.corpo.situacao], [200, 'convertido'])
})
