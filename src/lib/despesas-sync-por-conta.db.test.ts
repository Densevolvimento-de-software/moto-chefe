// Teste de banco (#634, PR6a): as Despesas (Importar do Banco) de um grupo convertido leem as respostas por conta. Só o mcp.ai é falso (fetch); a chave, a conversão,
// as respostas, as marcas por conta, o Salvar e a gravação das saídas rodam no Postgres descartável. A janela de cada conta se prova pelo que fica gravado e pelo
// `from` que o sync pediu ao mcp.ai: o falso devolve o extrato inteiro, e o sync corta por data.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import type { instalarMcpaiFalso } from '@/test/mcpai-falso'
import {
  apagarRedesDoTeste, contasLidas, conta, converterGrupoNaBase, instalarMcpaiDoSync, novoId, ordemDeLeitura, pedidosDeExtrato, semearLinha, semearRedeComAdmin, urlsAbertas as urlsAbertasDe,
  type Rede as RedeSemeada, type SementeDaConta,
} from '@/test/open-finance-sync-semente'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://mcp.invalido.test/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL

const PREFIXO = 'DSPCONTA'
const CHAVE = 'open_finance_por_conta'
const DIA = 86_400_000
const haDias = (n: number) => new Date(Date.now() - n * DIA)

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let sincronizarSaidas: typeof import('@/app/(dashboard)/despesas/open-finance')['sincronizarSaidas']
let salvarResposta: typeof import('./open-finance-respostas')['salvarResposta']
let converterGrupo: typeof import('./open-finance-conversao-gravacao')['converterGrupo']
let mcpai: typeof import('./mcpai')
let dataVenda: typeof import('./data-venda')
let sync: typeof import('./sync-incremental')
let soltarTrava: () => Promise<void>
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ sincronizarSaidas } = await import('@/app/(dashboard)/despesas/open-finance'))
  ;({ salvarResposta } = await import('./open-finance-respostas'))
  ;({ converterGrupo } = await import('./open-finance-conversao-gravacao'))
  mcpai = await import('./mcpai')
  dataVenda = await import('./data-venda')
  sync = await import('./sync-incremental')
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
let logs: ReturnType<typeof mock.method>[] = []
beforeEach(async () => {
  logs = [mock.method(console, 'log', () => {}), mock.method(console, 'error', () => {}), mock.method(console, 'warn', () => {})]
  await ligarLiberacao(db, CHAVE, 'todos')
})
afterEach(async () => {
  falso?.restaurar()
  falso = undefined
  mock.restoreAll()
  delete process.env.MCPAI_ENDPOINT_URL
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  if (envOriginal !== undefined) process.env.MCPAI_ENDPOINT_URL = envOriginal
  // As saídas, as marcas do grupo, as linhas por banco e o log apontam para o grupo sem cascata.
  await apagarRedesDoTeste(db, {
    contaIds, prefixo: PREFIXO, tabelasDoGrupo: ['despesas_open_finance', 'despesas_of_sync_status', 'open_finance_contas_despesa', 'pix_mcp_sync_status', 'log_acoes'],
  })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// ─── Fixtures ────────────────────────────────────────────────────────────────

type Rede = RedeSemeada & { usuario: string }

/** Uma Rede nova (Conta, grupo de uma loja e um Admin Geral), com a URL própria cifrada no grupo (null = sem chave própria). */
async function rede(rotulo: string, o: { url?: string | null } = {}): Promise<Rede> {
  const r = await semearRedeComAdmin(db, PREFIXO, rotulo, o)
  contaIds.push(r.contaId)
  return r
}

const converter = (g: Pick<Rede, 'grupoId'>) => converterGrupoNaBase(db, g)
const marcarGrupo = (g: Pick<Rede, 'grupoId'>, quando: Date) => db.insert(schema.despesasOfSyncStatus).values({ grupoId: g.grupoId, ultimaSincronizacao: quando })

type Semente = SementeDaConta
const linha = (g: Pick<Rede, 'grupoId' | 'contaId'>, contaMcpai: string, o: Semente = {}) => semearLinha(db, g, contaMcpai, o)
const sim = (o: Semente = {}): Semente => ({ despesa: true, ...o })

/** Saída (débito) da conta: o id do lançamento sai do da conta (único no teste) e do rótulo. */
const saida = (contaId: string, rotulo: string, date: string, o: Record<string, unknown> = {}) =>
  ({ id: `${contaId}-${rotulo}`, date, amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: `PIX ${rotulo}`, ...o })
const credito = (contaId: string, rotulo: string, date: string) => saida(contaId, rotulo, date, { amount: '10.00', type: 'CREDIT' })
/** Uma saída por prazo, `dias` dias atrás; o rótulo é `d<dias>`. */
const saidasHa = (contaId: string, ...dias: number[]) => dias.map(d => saida(contaId, `d${d}`, haDias(d).toISOString()))
const ids = (contaId: string, ...rotulos: (number | string)[]) => rotulos.map(r => `${contaId}-${typeof r === 'number' ? `d${r}` : r}`)

const instalar = (contas: ReturnType<typeof conta>[], extratos: Record<string, unknown[]>, o: Parameters<typeof instalarMcpaiDoSync>[2] = {}) => { falso = instalarMcpaiDoSync(contas, extratos, o) }
/** Cada conta com as saídas dos prazos pedidos; sem prazos, uma saída de 1 dia atrás. */
const instalarContas = (contas: ReturnType<typeof conta>[], dias: number[] = [1]) => instalar(contas, Object.fromEntries(contas.map(c => [c.id, saidasHa(c.id, ...dias)])))

/** Contas cujo extrato o sync pediu, em ordem alfabética. */
const lidas = () => contasLidas(falso)
/** As contas na ordem em que o sync pediu o extrato delas. */
const ordemLida = () => ordemDeLeitura(falso)
/** O `from` que o sync mandou ao mcp.ai para o extrato da conta. */
const fromDe = (contaMcpai: string) => pedidosDeExtrato(falso).find(c => c.contaIds?.includes(contaMcpai))?.from
const urlsAbertas = () => urlsAbertasDe(falso)
/** O `from` esperado: o dia anterior (o sync abre um dia para cada lado) ao dia do início da janela, em UTC. */
const diaAntesDe = (inicio: Date) => new Date(inicio.getTime() - DIA).toISOString().slice(0, 10)

type Modo = 'normal' | 'forcado' | 'completo'
const sincronizar = (g: Pick<Rede, 'grupoId' | 'contaId'>, modo: Modo = 'forcado') => sincronizarSaidas({ id: g.grupoId, contaId: g.contaId }, modo)
const gravados = async (g: Pick<Rede, 'grupoId'>) =>
  (await execRows(sql`select transacao_id from despesas_open_finance where grupo_id = ${g.grupoId} order by transacao_id`)).map(l => l.transacao_id as string)
// O execRows devolve a data como texto: vira Date aqui, num ponto só.
const comoData = (v: unknown) => (v == null ? null : new Date(v as string))
const marca = async (g: Pick<Rede, 'grupoId'>, contaMcpai: string) =>
  comoData((await execRows(sql`select despesa_lida_em from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${contaMcpai}`))[0].despesa_lida_em)
const marcaDoGrupo = async (g: Pick<Rede, 'grupoId'>) =>
  comoData((await execRows(sql`select ultima_sincronizacao from despesas_of_sync_status where grupo_id = ${g.grupoId}`))[0]?.ultima_sincronizacao)
const salvar = (g: Pick<Rede, 'grupoId' | 'usuario'>, contaMcpai: string, pedido: Record<string, unknown>) =>
  execRows(sql`select id from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${contaMcpai}`)
    .then(([l]) => salvarResposta({ grupoId: g.grupoId, linhaId: l.id as string, pedido, usuarioId: g.usuario }))
const recente = (d: Date | null | undefined) => !!d && Math.abs(Date.now() - d.getTime()) < 60_000
const dia = (d: Date) => dataVenda.hojeBrt(d)
/** O que o Salvar pede: "Sim" em Despesas desde o dia, sem PIX. */
const pedeSim = (desde: string) => ({ despesa: true, despesaDesde: desde, pix: false })
const linhaDa = async (g: Pick<Rede, 'grupoId'>, contaMcpai: string) =>
  (await execRows(sql`select banco, tipo, final, titular_documento, pix, despesa, respondido_em, ausente_desde, conta_id from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${contaMcpai}`))[0]

// ─── As contas que Despesas lê, e a partir de que dia ────────────────────────

test('E7: a conta com "Sim" e "Desde" grava só a saída de débito do dia do "Desde" em diante, pela URL do grupo', async () => {
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim({ despesaDesde: '2026-11-10' }))
  instalar([conta(x)], { [x]: [
    saida(x, 'antes', '2026-11-09T15:00:00.000Z'), saida(x, 'no-dia', '2026-11-10T15:00:00.000Z'), saida(x, 'depois', '2026-11-20T15:00:00.000Z'),
    credito(x, 'credito', '2026-11-20T15:00:00.000Z'),
  ] })

  assert.deepEqual(await sincronizar(g), { ok: true, contasPuladas: [] })
  assert.deepEqual(await gravados(g), ids(x, 'depois', 'no-dia'))
  assert.ok(recente(await marca(g, x)))
  assert.deepEqual(urlsAbertas(), [g.url], 'só a URL própria; a global (de outra empresa) nunca')
})

test('conta com "Sim" sem "Desde" grava as saídas desde o começo', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  instalar([conta(x)], { [x]: [saida(x, 'antiga', '2025-03-01T15:00:00.000Z'), saida(x, 'nova', haDias(1).toISOString())] })

  await sincronizar(g)
  assert.deepEqual(await gravados(g), ids(x, 'antiga', 'nova'))
})

test('borda do fuso: o dia da saída é o de Brasília quando a data tem hora, e o próprio dia quando vem sem hora', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim({ despesaDesde: '2026-11-10' }))
  instalar([conta(x)], { [x]: [
    saida(x, '22h-do-dia-anterior', '2026-11-10T01:00:00.000Z'), // 22h de 09/11 em Brasília
    saida(x, '00h10-do-desde', '2026-11-10T03:10:00.000Z'), // 00h10 de 10/11 em Brasília
    saida(x, 'sem-hora-anterior', '2026-11-09'),
    saida(x, 'sem-hora-do-desde', '2026-11-10'),
  ] })

  await sincronizar(g)
  assert.deepEqual(await gravados(g), ids(x, '00h10-do-desde', 'sem-hora-do-desde'))
})

test('E18: "Não", conta nova, conta sem linha, poupança da lista e conta que sumiu ficam fora, mesmo com o CNPJ do grupo e a linha por banco de hoje; o cartão guardado, que a lista não traz, não é lido nem marcado', async () => {
  const g = await rede('g')
  await converter(g)
  // A regra de hoje leria toda conta do CNPJ do grupo neste banco: a resposta é que manda.
  await db.insert(schema.openFinanceContasDespesa).values({ grupoId: g.grupoId, banco: 'Banco A', inicioEm: null })
  const [nao, nova, semLinha, poupancaGuardada, poupancaAoVivo, cartao, sumida, recebe] = ['nao', 'nova', 'semlinha', 'p1', 'p2', 'cartao', 'sumida', 'recebe'].map(novoId)
  await linha(g, nao)
  await linha(g, nova, { respondidoEm: null })
  await linha(g, poupancaGuardada, sim({ tipo: 'poupanca' }))
  await linha(g, poupancaAoVivo, sim())
  await linha(g, cartao, sim({ tipo: 'cartao' }))
  const falta = haDias(2)
  await linha(g, sumida, sim({ ausenteDesde: falta }))
  await linha(g, recebe, sim())
  const doGrupo = { titular: g.cnpj }
  // A lista do mcp.ai é quem diz o tipo (o sync o regrava): as duas poupanças vêm dela como poupança, a guardada como corrente também. O cartão e a sumida não vêm na lista BANK.
  const viva = [nao, nova, semLinha, recebe].map(id => conta(id, doGrupo))
  instalarContas(viva.concat([poupancaGuardada, poupancaAoVivo].map(id => conta(id, { ...doGrupo, subtype: 'SAVINGS_ACCOUNT' }))))

  assert.deepEqual(await sincronizar(g), { ok: true, contasPuladas: [] })
  assert.deepEqual(lidas(), [recebe])
  assert.deepEqual(await gravados(g), ids(recebe, 1))
  // A conta que a página ainda não leu é anotada, sem resposta (T6); a sumida segue sumida desde a 1ª falta, e o cartão não é marcado.
  assert.deepEqual(await linhaDa(g, semLinha), { banco: 'Banco A', tipo: 'corrente', final: '3210', titular_documento: g.cnpj, pix: false, despesa: false, respondido_em: null, ausente_desde: null, conta_id: g.contaId })
  assert.equal(comoData((await linhaDa(g, sumida)).ausente_desde)?.getTime(), falta.getTime())
  assert.equal((await linhaDa(g, cartao)).ausente_desde, null)
})

test('T6: o sync de Despesas também grava a lista do mcp.ai: anota a nova, reabre a que voltou (e a lê), marca a corrente que não veio e nunca o cartão', async () => {
  const g = await rede('g')
  await converter(g)
  const [semLinha, voltou, sumiu, cartao] = [novoId('semlinha'), novoId('voltou'), novoId('sumiu'), novoId('cartao')]
  await linha(g, voltou, sim({ ausenteDesde: haDias(2), despesaLidaEm: haDias(5), banco: 'Banco Guardado' }))
  await linha(g, sumiu, sim())
  await linha(g, cartao, sim({ tipo: 'cartao' }))
  instalarContas([conta(semLinha, { titular: g.cnpj }), conta(voltou)])

  await sincronizar(g)
  assert.equal((await linhaDa(g, semLinha)).respondido_em, null)
  const reaberta = await linhaDa(g, voltou)
  assert.deepEqual([reaberta.ausente_desde, reaberta.despesa, reaberta.banco], [null, true, 'Banco A'])
  assert.deepEqual(lidas(), [voltou])
  assert.deepEqual(await gravados(g), ids(voltou, 1))
  assert.ok(recente(comoData((await linhaDa(g, sumiu)).ausente_desde)))
  assert.equal((await linhaDa(g, cartao)).ausente_desde, null)
})

// T6 (revê a T5 do PR5): o tipo guardado não protege a conta da leitura de hoje; a lista do mcp.ai o regrava, como a página já fazia (ver o mesmo teste do PIX).
test('T6: poupança guardada com "Sim" que a lista traz como corrente vira corrente e é lida', async () => {
  const g = await rede('g')
  await converter(g)
  const voltouCorrente = novoId('poupanca-que-virou-corrente')
  await linha(g, voltouCorrente, sim({ tipo: 'poupanca' }))
  instalarContas([conta(voltouCorrente)])

  await sincronizar(g)
  assert.equal((await linhaDa(g, voltouCorrente)).tipo, 'corrente')
  assert.deepEqual(lidas(), [voltouCorrente])
  assert.deepEqual(await gravados(g), ids(voltouCorrente, 1))
})

test('E10: conta de titular de loja de outra Rede fica fora com "Sim" forjado no banco, e nada dela sai na resposta nem no log', async () => {
  const outra = await rede('outra')
  const g = await rede('g')
  await converter(g)
  const [guardado, aoVivo, legitima] = [novoId('guardado'), novoId('aovivo'), novoId('legitima')]
  await linha(g, guardado, sim({ titularDocumento: outra.cnpj }))
  // O banco não informou o titular na última leitura da página; ao vivo ele vem.
  await linha(g, aoVivo, sim())
  await linha(g, legitima, sim())
  instalarContas([conta(guardado, { titular: outra.cnpj }), conta(aoVivo, { titular: outra.cnpj }), conta(legitima)])

  const r = await sincronizar(g)
  assert.deepEqual(lidas(), [legitima])
  assert.deepEqual(await gravados(g), ids(legitima, 1))
  const visto = JSON.stringify([r, logs.map(m => m.mock.calls.map(c => c.arguments))])
  for (const segredo of [outra.cnpj, guardado, aoVivo, g.url!]) assert.equal(visto.includes(segredo), false, 'a resposta e o log não levam id, titular nem URL')
})

test('conta de titular fora do MOVA e conta sem titular, com "Sim", entram sem precisar de linha por conta de hoje', async () => {
  const g = await rede('g')
  await converter(g)
  const [fora, semTitular] = [novoId('fora'), novoId('sem')]
  await linha(g, fora, sim())
  await linha(g, semTitular, sim())
  instalarContas([conta(fora, { titular: cnpjDeTeste() }), conta(semTitular)])

  await sincronizar(g)
  assert.deepEqual(await gravados(g), [...ids(fora, 1), ...ids(semTitular, 1)].sort())
})

// ─── A janela de cada conta ──────────────────────────────────────────────────

test('E7: conta que volta de "Não" para "Sim" pelo Salvar lê desde o "Desde", mesmo com saída mais velha que o último sync do grupo', async () => {
  const g = await rede('g')
  await converter(g)
  await marcarGrupo(g, haDias(3))
  const x = novoId('x')
  await linha(g, x, { despesaLidaEm: haDias(3) })
  await salvar(g, x, pedeSim(dia(haDias(90))))
  assert.equal(await marca(g, x), null)
  instalarContas([conta(x)], [100, 80, 40, 1])

  await sincronizar(g)
  assert.deepEqual(await gravados(g), ids(x, 1, 40, 80).sort())
  assert.ok(recente(await marca(g, x)))
})

test('conta já marcada lê a janela da marca (a marca menos 30 dias): a saída anterior a ela não é gravada', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim({ despesaLidaEm: haDias(20) }))
  instalarContas([conta(x)], [60, 40, 1])

  await sincronizar(g)
  assert.deepEqual(await gravados(g), ids(x, 1, 40).sort())
  assert.equal(fromDe(x), diaAntesDe(haDias(50)))
  assert.ok(recente(await marca(g, x)))
})

test('o "Desde" é o piso do extrato pedido: sem marca ele vale no lugar do histórico, e com marca vale o mais tarde dos dois', async () => {
  const g = await rede('g')
  await converter(g)
  const [semMarca, marcaAntesDoDesde, marcaDepoisDoDesde] = [novoId('sem-marca'), novoId('marca-antes'), novoId('marca-depois')]
  const desde = dia(haDias(35))
  await linha(g, semMarca, sim({ despesaDesde: desde }))
  await linha(g, marcaAntesDoDesde, sim({ despesaDesde: desde, despesaLidaEm: haDias(10) })) // marca menos 30 dias = 40 dias atrás: antes do "Desde"
  await linha(g, marcaDepoisDoDesde, sim({ despesaDesde: desde, despesaLidaEm: haDias(80) })) // marca menos 30 dias = 110 dias atrás
  instalarContas([conta(semMarca), conta(marcaAntesDoDesde), conta(marcaDepoisDoDesde)])

  await sincronizar(g)
  const pisoDoDesde = new Date(`${desde}T00:00:00.000Z`)
  assert.equal(fromDe(semMarca), diaAntesDe(pisoDoDesde))
  assert.equal(fromDe(marcaAntesDoDesde), diaAntesDe(pisoDoDesde))
  assert.equal(fromDe(marcaDepoisDoDesde), diaAntesDe(pisoDoDesde), 'a marca antiga não recua o extrato para antes do "Desde"')
})

test('o sync completo ignora a marca de cada conta (mas não o "Desde"); o forçado lê só a janela da marca', async () => {
  const g = await rede('g')
  await converter(g)
  const [comDesde, semDesde] = [novoId('com-desde'), novoId('sem-desde')]
  const desde = dia(haDias(35))
  await linha(g, comDesde, sim({ despesaDesde: desde, despesaLidaEm: haDias(5) }))
  await linha(g, semDesde, sim({ despesaLidaEm: haDias(5) }))
  instalarContas([conta(comDesde), conta(semDesde)], [60, 40, 20, 1])

  await sincronizar(g, 'forcado')
  assert.deepEqual(await gravados(g), [...ids(comDesde, 1, 20), ...ids(semDesde, 1, 20)].sort(), 'forçado: a marca de 5 dias, menos 30, é de 35 dias atrás')

  falso!.restaurar()
  instalarContas([conta(comDesde), conta(semDesde)], [60, 40, 20, 1])
  await sincronizar(g, 'completo')
  assert.deepEqual(await gravados(g), [...ids(comDesde, 1, 20), ...ids(semDesde, 1, 20, 40, 60)].sort(), 'completo: o histórico da conta sem "Desde" e do "Desde" em diante na outra')
  assert.equal(fromDe(semDesde), diaAntesDe(sync.HISTORICO_DESDE))
})

test('E7: no modo normal o cache de 10 minutos do grupo vale, e o sync forçado o ignora', async () => {
  const g = await rede('g')
  await converter(g)
  await marcarGrupo(g, new Date(Date.now() - 60_000))
  const x = novoId('x')
  await linha(g, x, sim())
  instalarContas([conta(x)])

  assert.deepEqual(await sincronizar(g, 'normal'), { ok: true, contasPuladas: [] })
  assert.deepEqual(falso!.chamadas, [], 'o cache valido não abre o mcp.ai')
  assert.deepEqual(await gravados(g), [])

  await sincronizar(g, 'forcado')
  assert.deepEqual(await gravados(g), ids(x, 1))
})

test('conversão no meio do mês: a 1ª sincronização nova grava as mesmas saídas que a de hoje gravaria, sem buraco e sem linha a mais', async () => {
  const g = await rede('g')
  const marcaDoGrupoAntes = haDias(15)
  await marcarGrupo(g, marcaDoGrupoAntes)
  // A regra de hoje lê o banco inteiro pela linha por banco: toda conta do CNPJ do grupo.
  await db.insert(schema.openFinanceContasDespesa).values({ grupoId: g.grupoId, banco: 'Banco A', inicioEm: null })
  const x = novoId('x')
  instalarContas([conta(x, { titular: g.cnpj })], [60, 40, 20, 1])
  // O que o sync de hoje leria neste grupo, antes da conversão: da marca do grupo menos a margem, pelas linhas de hoje.
  const hoje = await mcpai.buscarSaidasOpenFinance(sync.desdeDoSync(marcaDoGrupoAntes, sync.MARGEM_SYNC_DIAS, sync.HISTORICO_DESDE), new Date(), { id: g.grupoId, cnpj: g.cnpj }, [{ banco: 'Banco A', contaId: null, inicioEm: null }])
  assert.ok(hoje.ok)
  const esperado = hoje.transacoes.map(t => t.transacaoId).sort()
  assert.deepEqual(esperado, ids(x, 1, 20, 40).sort(), 'a saída de 60 dias fica fora da janela de hoje')

  const convertido = await converterGrupo({ grupoId: g.grupoId, usuarioId: g.usuario })
  assert.equal(convertido.ok, true)
  assert.equal((await marca(g, x))?.getTime(), marcaDoGrupoAntes.getTime(), 'a conta que fica "Sim" em Despesas herda a marca do grupo')
  await sincronizar(g)
  assert.deepEqual(await gravados(g), esperado)
})

test('conversão: o dia do "Desde" é o de Brasília do início de hoje, e a saída de antes do início segue de fora', async () => {
  const g = await rede('g')
  const inicioEm = new Date('2026-09-01T03:00:00.000Z') // meia-noite de 01/09 em Brasília
  await db.insert(schema.openFinanceContasDespesa).values({ grupoId: g.grupoId, banco: 'Banco A', inicioEm: null })
  const x = novoId('x')
  const saidas = [
    saida(x, '22h-antes', '2026-09-01T01:00:00.000Z'), saida(x, '00h10-do-inicio', '2026-09-01T03:10:00.000Z'), saida(x, 'depois', '2026-09-02T12:00:00.000Z'),
  ]
  instalar([conta(x, { titular: g.cnpj })], { [x]: saidas })
  // O início é o de hoje (a linha por conta da regra de hoje, com o início): só entra o que a regra de hoje deixaria entrar.
  const hoje = await mcpai.buscarSaidasOpenFinance(sync.HISTORICO_DESDE, new Date(), { id: g.grupoId, cnpj: g.cnpj }, [{ banco: 'Banco A', contaId: null, inicioEm }])
  assert.ok(hoje.ok)
  const esperado = hoje.transacoes.map(t => t.transacaoId).sort()
  assert.deepEqual(esperado, ids(x, '00h10-do-inicio', 'depois').sort())
  await db.delete(schema.openFinanceContasDespesa)
  await db.insert(schema.openFinanceContasDespesa).values({ grupoId: g.grupoId, banco: 'Banco A', inicioEm })

  assert.equal((await converterGrupo({ grupoId: g.grupoId, usuarioId: g.usuario })).ok, true)
  assert.equal((await execRows(sql`select despesa_desde::text as d from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${x}`))[0].d, '2026-09-01')
  await sincronizar(g)
  assert.deepEqual(await gravados(g), esperado)
})

// ─── Duplicata e reemissão ───────────────────────────────────────────────────

test('saída já gravada pela regra de hoje e lida de novo continua uma linha só, com a categoria e o lançamento que ela já tinha', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  const [s] = saidasHa(x, 1)
  await db.insert(schema.despesasOpenFinance).values({
    grupoId: g.grupoId, contaId: x, banco: 'Banco A', transacaoId: s.id, data: haDias(1), valor: '-10.00', categoria: 'Combustível', lancadoEm: haDias(1),
  })
  instalar([conta(x)], { [x]: [s] })

  await sincronizar(g)
  const linhas = await execRows(sql`select transacao_id, categoria, lancado_em is not null as lancado from despesas_open_finance where grupo_id = ${g.grupoId}`)
  assert.deepEqual(linhas, [{ transacao_id: s.id, categoria: 'Combustível', lancado: true }])
})

test('o banco reemite a saída com id novo: a linha antiga assume o id e a categoria dela fica, sem linha duplicada', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  const antiga = ids(x, 'antiga')[0]
  // Meio-dia em Brasília: com a hora de agora, das 23h50 às 23h59 a reemissão (+10 min) caía no dia seguinte e o teste falhava.
  const quando = new Date(dataVenda.inicioDoDiaBrt(dia(haDias(2))).getTime() + 12 * 3_600_000)
  await db.insert(schema.despesasOpenFinance).values({
    grupoId: g.grupoId, contaId: x, banco: 'Banco A', transacaoId: antiga, data: quando, valor: '-10.00', descricao: 'PIX fornecedor', categoria: 'Combustível', lancadoEm: quando,
  })
  // O mesmo dia (em Brasília), valor e descrição, com id novo e a hora real.
  instalar([conta(x)], { [x]: [saida(x, 'nova', new Date(quando.getTime() + 600_000).toISOString(), { description: 'PIX fornecedor' })] })

  await sincronizar(g)
  const linhas = await execRows(sql`select transacao_id, categoria, lancado_em is not null as lancado from despesas_open_finance where grupo_id = ${g.grupoId}`)
  assert.deepEqual(linhas, [{ transacao_id: ids(x, 'nova')[0], categoria: 'Combustível', lancado: true }])
})

// ─── Cada conta é gravada e marcada na hora; erro do banco não chega à tela ──────────────────────────────

test('conta pulada (o mcp.ai não respondeu): sem marca nela e sem avançar a do grupo; as outras seguem gravadas e marcadas', async () => {
  const g = await rede('g')
  await converter(g)
  const antigaDoGrupo = haDias(2)
  await marcarGrupo(g, antigaDoGrupo)
  const [boa, pulada] = [novoId('boa'), novoId('pulada')]
  await linha(g, boa, sim())
  await linha(g, pulada, sim({ banco: 'Banco Pulado' }))
  instalar([conta(boa), conta(pulada, { bank: 'Banco Pulado' })], { [boa]: saidasHa(boa, 1), [pulada]: [] }, { puladas: [pulada] })

  assert.deepEqual(await sincronizar(g), { ok: true, contasPuladas: ['Banco Pulado'] })
  assert.deepEqual(await gravados(g), ids(boa, 1))
  assert.ok(recente(await marca(g, boa)))
  assert.equal(await marca(g, pulada), null)
  assert.equal((await marcaDoGrupo(g))?.getTime(), antigaDoGrupo.getTime())
})

test('C2: a conta lida inteira fica gravada e marcada antes da próxima; se a 2ª falha, a 1ª segue gravada e marcada, a 2ª não, e a marca do grupo não anda', async () => {
  const g = await rede('g')
  await converter(g)
  const antigaDoGrupo = haDias(2)
  await marcarGrupo(g, antigaDoGrupo)
  const [primeira, segunda] = [novoId('primeira'), novoId('segunda')]
  const marcaDaSegunda = haDias(3)
  await linha(g, primeira, sim({ despesaLidaEm: haDias(10) }))
  await linha(g, segunda, sim({ despesaLidaEm: marcaDaSegunda }))
  instalar([conta(segunda), conta(primeira)], { [primeira]: saidasHa(primeira, 1), [segunda]: saidasHa(segunda, 1) }, { falhas: [segunda] })

  assert.equal((await sincronizar(g)).ok, false)
  assert.deepEqual(ordemLida(), [primeira, segunda], 'a de marca mais antiga primeiro')
  assert.deepEqual(await gravados(g), ids(primeira, 1))
  assert.ok(recente(await marca(g, primeira)))
  assert.equal((await marca(g, segunda))?.getTime(), marcaDaSegunda.getTime())
  assert.equal((await marcaDoGrupo(g))?.getTime(), antigaDoGrupo.getTime())

  // A próxima atualização lê só o que faltou: a 1ª já está em dia (janela curta) e a 2ª, que ficou com a marca antiga, vai primeiro.
  falso!.restaurar()
  instalarContas([conta(segunda), conta(primeira)])
  assert.deepEqual(await sincronizar(g), { ok: true, contasPuladas: [] })
  assert.deepEqual(ordemLida(), [segunda, primeira])
  assert.deepEqual(await gravados(g), [...ids(primeira, 1), ...ids(segunda, 1)].sort())
  assert.ok(recente(await marcaDoGrupo(g)))
})

test('Salvar durante a leitura que zera a marca de uma conta que voltou a "Sim" não é desfeito pela gravação da marca', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim({ despesaLidaEm: haDias(3) }))
  // Enquanto o extrato é lido: o admin responde "Não" e "Sim" de novo (a marca zera e a resposta ganha a hora de agora).
  instalar([conta(x)], { [x]: saidasHa(x, 1) }, {
    aoLerExtrato: async () => {
      await salvar(g, x, { despesa: false, despesaDesde: null, pix: false })
      await salvar(g, x, pedeSim(dia(haDias(30))))
    },
  })

  await sincronizar(g)
  assert.equal(await marca(g, x), null, 'a próxima leitura da conta recomeça do "Desde"')
})

const FRASE_CONTAS = 'Erro ao ler as contas do grupo'
const FRASE_GRAVACAO = 'Erro ao gravar as saídas do grupo'
const vistoPor = (r: unknown) => JSON.stringify([r, logs.map(m => m.mock.calls.map(c => c.arguments))])

test('C1: falha do banco ao escolher as contas volta como uma frase só: a resposta e o log não levam SQL, id de conta nem titular', async () => {
  const g = await rede('g')
  await converter(g)
  const [semLinha, recebe] = [novoId('semlinha'), novoId('recebe')]
  await linha(g, recebe, sim())
  instalarContas([conta(semLinha, { titular: g.cnpj }), conta(recebe)])
  // O banco recusa justo a gravação da conta nova na lista, que leva o id da conta e o titular nos parâmetros do INSERT.
  const desfazer = await falharInsertQuando(db, 'open_finance_contas', `new.conta_mcpai = '${semLinha}'`)
  try {
    const r = await sincronizar(g)
    assert.deepEqual(r, { ok: false, erro: FRASE_CONTAS })
    const visto = vistoPor(r)
    for (const segredo of ['Failed query', 'insert into', semLinha, g.cnpj, MENSAGEM_DA_FALHA]) assert.equal(visto.includes(segredo), false, `a resposta e o log não levam: ${segredo}`)
  } finally {
    await desfazer()
  }
  assert.deepEqual(await gravados(g), [], 'sem conseguir escolher as contas, nada é lido')
})

test('C1: falha do banco ao gravar as saídas de uma conta volta como uma frase só, sem SQL, id de lançamento nem favorecido, e a marca dela não anda', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  instalar([conta(x)], { [x]: [{ ...saidasHa(x, 1)[0], paymentData: { recipient: 'Favorecido Sintetico de Teste' } }] })
  const desfazer = await falharInsertQuando(db, 'despesas_open_finance', `new.conta_id = '${x}'`)
  try {
    const r = await sincronizar(g)
    assert.deepEqual(r, { ok: false, erro: FRASE_GRAVACAO })
    const visto = vistoPor(r)
    for (const segredo of ['Failed query', 'insert into', x, ids(x, 1)[0], 'Favorecido Sintetico', MENSAGEM_DA_FALHA]) assert.equal(visto.includes(segredo), false, `a resposta e o log não levam: ${segredo}`)
  } finally {
    await desfazer()
  }
  assert.equal(await marca(g, x), null)
  assert.equal(await marcaDoGrupo(g), null)
})

// ─── O jeito de hoje segue valendo fora do fluxo novo ────────────────────────

test('E22: chave desligada, ligada sem conversão, ou convertido sem URL própria: Despesas são as de hoje (CNPJ do grupo, linha por banco) e as marcas por conta não se mexem', async () => {
  const marcaVelha = haDias(9)
  const hojeLido = async (g: Rede, reserva: string, outra: string) => {
    await db.insert(schema.openFinanceContasDespesa).values({ grupoId: g.grupoId, banco: 'Banco A', inicioEm: null })
    // A marca do grupo é de 20 dias (janela de 50): a saída de 40 dias entra e a de 60 não. Com a marca da conta (9 dias, janela de 39) a de 40 ficaria de fora.
    await marcarGrupo(g, haDias(20))
    instalarContas([conta(reserva, { titular: g.cnpj }), conta(outra)], [60, 40, 1])
    await sincronizar(g)
    // Só a conta do CNPJ do grupo é lida (pela linha por banco), mesmo com "Não" nela e "Sim" na outra.
    assert.deepEqual(lidas(), [reserva])
    assert.deepEqual(await gravados(g), ids(reserva, 1, 40).sort())
    falso!.restaurar()
  }

  const desligada = await rede('desligada')
  await converter(desligada)
  const [r1, o1] = [novoId('reserva'), novoId('outra')]
  await linha(desligada, r1, { despesaLidaEm: marcaVelha })
  await linha(desligada, o1, sim({ despesaLidaEm: marcaVelha }))
  await desligarLiberacao(db, CHAVE)
  await hojeLido(desligada, r1, o1)
  assert.equal((await marca(desligada, r1))?.getTime(), marcaVelha.getTime())
  assert.equal((await marca(desligada, o1))?.getTime(), marcaVelha.getTime())

  await ligarLiberacao(db, CHAVE, 'todos')
  const semConversao = await rede('semconversao')
  const [r2, o2] = [novoId('reserva'), novoId('outra')]
  await linha(semConversao, r2, { despesaLidaEm: marcaVelha })
  await linha(semConversao, o2, sim({ despesaLidaEm: marcaVelha }))
  await hojeLido(semConversao, r2, o2)
  assert.equal((await marca(semConversao, r2))?.getTime(), marcaVelha.getTime())
  assert.equal((await marca(semConversao, o2))?.getTime(), marcaVelha.getTime())

  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  const semUrl = await rede('semurl', { url: null })
  await converter(semUrl)
  const [r3, o3] = [novoId('reserva'), novoId('outra')]
  await linha(semUrl, r3, { despesaLidaEm: marcaVelha })
  await linha(semUrl, o3, sim({ despesaLidaEm: marcaVelha }))
  await hojeLido(semUrl, r3, o3)
  assert.equal((await marca(semUrl, r3))?.getTime(), marcaVelha.getTime())
  assert.equal((await marca(semUrl, o3))?.getTime(), marcaVelha.getTime())
})

// ─── O Salvar e a marca ──────────────────────────────────────────────────────

test('o Salvar zera a marca de Despesas quando a conta vai de "Não" para "Sim" ou o "Desde" fica mais cedo; "Sim" que só muda o custo do PIX, ou o "Desde" mais tarde, mantém', async () => {
  const g = await rede('g')
  await converter(g)
  const [naoParaSim, desdeMaisCedo, soCusto, desdeMaisTarde, simParaNao] = ['a', 'b', 'c', 'd', 'e'].map(novoId)
  const antes = haDias(4)
  await linha(g, naoParaSim, { despesaLidaEm: antes })
  await linha(g, desdeMaisCedo, sim({ despesaDesde: '2026-11-10', despesaLidaEm: antes }))
  await linha(g, soCusto, sim({ despesaDesde: '2026-11-10', pix: true, despesaLidaEm: antes }))
  await linha(g, desdeMaisTarde, sim({ despesaDesde: '2026-11-10', despesaLidaEm: antes }))
  await linha(g, simParaNao, sim({ despesaDesde: '2026-11-10', despesaLidaEm: antes }))

  await salvar(g, naoParaSim, pedeSim('2026-11-10'))
  await salvar(g, desdeMaisCedo, pedeSim('2026-11-01'))
  await salvar(g, soCusto, { despesa: true, despesaDesde: '2026-11-10', pix: true, custo: '0,20' })
  await salvar(g, desdeMaisTarde, pedeSim('2026-11-20'))
  await salvar(g, simParaNao, { despesa: false, despesaDesde: null, pix: false })
  assert.equal(await marca(g, naoParaSim), null)
  assert.equal(await marca(g, desdeMaisCedo), null)
  assert.equal((await marca(g, soCusto))?.getTime(), antes.getTime())
  assert.equal((await marca(g, desdeMaisTarde))?.getTime(), antes.getTime())
  assert.equal((await marca(g, simParaNao))?.getTime(), antes.getTime())
})

test('a conversão copia a marca de Despesas do grupo só para as contas com "Sim" em Despesas, e a conta sem marca do grupo lê desde o "Desde"', async () => {
  const g = await rede('g')
  const marcaDoGrupoAntes = haDias(6)
  await marcarGrupo(g, marcaDoGrupoAntes)
  await db.insert(schema.openFinanceContasDespesa).values({ grupoId: g.grupoId, banco: 'Banco A', inicioEm: null })
  const [recebe, reserva] = [novoId('recebe'), novoId('reserva')]
  // A conta de outro CNPJ fica fora das Despesas de hoje: a conversão responde "Não" nela.
  instalarContas([conta(recebe, { titular: g.cnpj }), conta(reserva, { titular: cnpjDeTeste() })])
  assert.equal((await converterGrupo({ grupoId: g.grupoId, usuarioId: g.usuario })).ok, true)
  assert.equal((await marca(g, recebe))?.getTime(), marcaDoGrupoAntes.getTime())
  assert.equal(await marca(g, reserva), null)

  // Grupo que nunca sincronizou Despesas: sem marca para herdar.
  falso!.restaurar()
  const h = await rede('h')
  await db.insert(schema.openFinanceContasDespesa).values({ grupoId: h.grupoId, banco: 'Banco A', inicioEm: null })
  const y = novoId('y')
  instalarContas([conta(y, { titular: h.cnpj })])
  assert.equal((await converterGrupo({ grupoId: h.grupoId, usuarioId: h.usuario })).ok, true)
  assert.equal(await marca(h, y), null)
})

// ─── Isolamento entre grupos e Contas ────────────────────────────────────────

test('a linha da mesma conta do mcp.ai em outra Conta não é lida nem marcada: a marca e a resposta de cada grupo são só dele, e nada de B é gravado em A', async () => {
  const g = await rede('g')
  const h = await rede('h')
  await converter(g)
  await converter(h)
  const [compartilhada, soDoOutro] = [novoId('comp'), novoId('so-do-outro')]
  const marcaDoOutro = haDias(7)
  await linha(g, compartilhada, sim())
  await linha(h, compartilhada, { despesaLidaEm: marcaDoOutro })
  // `soDoOutro` só tem "Sim" na linha de H: G a vê ao vivo (CNPJ do grupo), mas não tem resposta dela.
  await linha(h, soDoOutro, sim({ despesaLidaEm: marcaDoOutro }))
  instalarContas([conta(compartilhada, { titular: g.cnpj }), conta(soDoOutro, { titular: g.cnpj })])

  await sincronizar(g)
  assert.deepEqual(lidas(), [compartilhada])
  assert.ok(recente(await marca(g, compartilhada)))
  assert.equal((await marca(h, compartilhada))?.getTime(), marcaDoOutro.getTime())
  assert.equal((await marca(h, soDoOutro))?.getTime(), marcaDoOutro.getTime())
  assert.deepEqual(await gravados(h), [])
  // G anotou a conta que só H respondeu, como linha dele e da Conta dele, sem resposta; a linha de H não mudou.
  assert.deepEqual(await linhaDa(g, soDoOutro), { banco: 'Banco A', tipo: 'corrente', final: '3210', titular_documento: g.cnpj, pix: false, despesa: false, respondido_em: null, ausente_desde: null, conta_id: g.contaId })
  assert.equal((await linhaDa(h, soDoOutro)).despesa, true)

  // O sync de H lê só a conta que H respondeu "Sim" e não mexe na linha de G.
  const marcaDeG = await marca(g, compartilhada)
  falso!.restaurar()
  instalarContas([conta(compartilhada), conta(soDoOutro)])
  await sincronizar(h)
  assert.deepEqual(lidas(), [soDoOutro])
  assert.equal((await marca(g, compartilhada))?.getTime(), marcaDeG?.getTime())
  assert.equal((await marca(h, compartilhada))?.getTime(), marcaDoOutro.getTime())
  assert.deepEqual(await gravados(g), ids(compartilhada, 1))
})

test('o sync lê as linhas do grupo E da Conta dele: com a Conta de outra Rede no lugar, nenhuma conta é lida, gravada nem marcada', async () => {
  const g = await rede('g')
  const h = await rede('h')
  await converter(g)
  const x = novoId('x')
  const marcaAntes = haDias(5)
  await linha(g, x, sim({ despesaLidaEm: marcaAntes }))
  // Sem titular: o que barra a leitura é a Conta no where, e não "titular de loja de outra Rede".
  instalarContas([conta(x)])

  await sincronizarSaidas({ id: g.grupoId, contaId: h.contaId }, 'forcado')
  assert.deepEqual(lidas(), [])
  assert.deepEqual(await gravados(g), [])
  assert.equal((await marca(g, x))?.getTime(), marcaAntes.getTime())
})
