// Teste de banco (#634, PR5a): o PIX de um grupo convertido lê as respostas por conta. Só o mcp.ai é falso (fetch); a chave, a conversão, as respostas,
// as marcas por conta, o Salvar e a gravação do PIX rodam no Postgres descartável. A janela de cada conta se prova pelo que fica gravado: o sync
// corta o extrato por data, e o falso devolve o extrato inteiro.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearGrupo } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'
import {
  apagarRedesDoTeste, contasLidas, conta, converterGrupoNaBase, instalarMcpaiDoSync, novoId, ordemDeLeitura, semearLinha, semearRedeComAdmin, urlsAbertas as urlsAbertasDe,
  type Rede as RedeSemeada, type SementeDaConta,
} from '@/test/open-finance-sync-semente'
import { falharInsertQuando, MENSAGEM_DA_FALHA } from '@/test/falhar-insert'

const urlDoBanco = process.env.TEST_DATABASE_URL
if (!urlDoBanco || !['localhost', '127.0.0.1'].includes(new URL(urlDoBanco).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = urlDoBanco
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://mcp.invalido.test/global/token-global-ficticio'
const URL_PROPRIA = 'https://mcp.invalido.test/mcp/segredo-ficticio-injetado'
const envOriginal = process.env.MCPAI_ENDPOINT_URL

const PREFIXO = 'PXCONTA'
const CHAVE = 'open_finance_por_conta'
const DIA = 86_400_000
const haDias = (n: number) => new Date(Date.now() - n * DIA)

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let cifrar: typeof import('@/lib/cripto')['cifrar']
let mcpai: typeof import('./mcpai')
let sincronizarPix: typeof import('./pix-sync')['sincronizarPix']
let salvarResposta: typeof import('./open-finance-respostas')['salvarResposta']
let converterGrupo: typeof import('./open-finance-conversao-gravacao')['converterGrupo']
let sync: typeof import('./sync-incremental')
let soltarTrava: () => Promise<void>
// Roda uma vez, logo depois de a credencial PRÓPRIA do grupo ser lida: é o Admin Geral que tira a URL no meio da sincronização (a janela entre a decisão e a leitura).
let depoisDaLeituraDaCredencial: (() => Promise<void>) | undefined
before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ cifrar } = await import('@/lib/cripto'))
  // A leitura segue a de verdade; só o momento é espiado, para o teste mexer no banco exatamente depois dela.
  const credencial = await import('@/lib/mcpai-credencial')
  mock.module('@/lib/mcpai-credencial', {
    namedExports: {
      ...credencial,
      credencialMcpDoGrupoPorId: async (...args: Parameters<typeof credencial.credencialMcpDoGrupoPorId>) => {
        const lida = await credencial.credencialMcpDoGrupoPorId(...args)
        const gancho = depoisDaLeituraDaCredencial
        depoisDaLeituraDaCredencial = undefined
        await gancho?.()
        return lida
      },
    },
  })
  mcpai = await import('./mcpai')
  ;({ sincronizarPix } = await import('./pix-sync'))
  ;({ salvarResposta } = await import('./open-finance-respostas'))
  ;({ converterGrupo } = await import('./open-finance-conversao-gravacao'))
  sync = await import('./sync-incremental')
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
let logs: ReturnType<typeof mock.method>[] = []
let emVoo = 0
let maxEmVoo = 0
beforeEach(async () => {
  logs = [mock.method(console, 'log', () => {}), mock.method(console, 'error', () => {}), mock.method(console, 'warn', () => {})]
  emVoo = 0
  maxEmVoo = 0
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
  // O PIX, a marca do grupo e o log apontam para o grupo sem cascata.
  await apagarRedesDoTeste(db, { contaIds, prefixo: PREFIXO, tabelasDoGrupo: ['pix_recebimentos_mcp', 'pix_mcp_sync_status', 'log_acoes'] })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// ─── Fixtures ────────────────────────────────────────────────────────────────

type Rede = RedeSemeada & { usuario: string }
type Grupo = Pick<Rede, 'grupoId' | 'contaId' | 'cnpj' | 'usuario'> & { url: string | null }

/** Uma Rede nova (Conta, grupo de uma loja e um Admin Geral), com a URL própria cifrada no grupo (null = sem chave própria) e os ids do Editar grupo. */
async function rede(rotulo: string, o: { url?: string | null; ids?: string[] } = {}): Promise<Rede> {
  const r = await semearRedeComAdmin(db, PREFIXO, rotulo, o)
  contaIds.push(r.contaId)
  return r
}

/** Outro grupo na mesma Rede, com URL própria. */
async function outroGrupo(r: Rede, rotulo: string): Promise<Grupo> {
  const cnpj = cnpjDeTeste()
  const { grupoId } = await semearGrupo(db, r.contaId, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj })
  const url = `https://mcp.invalido.test/mcp/segredo-ficticio-${randomUUID()}`
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(url)} where id = ${grupoId}`)
  return { grupoId, contaId: r.contaId, cnpj, usuario: r.usuario, url }
}

const converter = (g: Pick<Grupo, 'grupoId'>) => converterGrupoNaBase(db, g)
const marcarGrupo = (g: Pick<Grupo, 'grupoId'>, quando: Date) => db.insert(schema.pixMcpSyncStatus).values({ grupoId: g.grupoId, ultimaSincronizacao: quando })

type Semente = SementeDaConta
const linha = (g: Pick<Grupo, 'grupoId' | 'contaId'>, contaMcpai: string, o: Semente = {}) => semearLinha(db, g, contaMcpai, o)
const sim = (o: Semente = {}): Semente => ({ pix: true, ...o })

/** Um crédito PIX da conta, `dias` dias atrás: o id do lançamento sai do da conta (único no teste) e dos dias. */
const pix = (contaId: string, dias: number) => ({ id: `${contaId}-d${dias}`, date: haDias(dias).toISOString(), amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'recebido' })
const ids = (contaId: string, ...dias: number[]) => dias.map(d => `${contaId}-d${d}`)

/**
 * Instala o mcp.ai falso (ver `instalarMcpaiDoSync`) e conta quantas chamadas estão abertas ao mesmo tempo: a leitura de uma conta por vez nunca passa de 1.
 */
function instalar(contas: ReturnType<typeof conta>[], extratos: Record<string, unknown[]>, o: { puladas?: string[]; falhas?: string[]; aoLerExtrato?: () => Promise<unknown> } = {}) {
  falso = instalarMcpaiDoSync(contas, extratos, o)
  const doFalso = globalThis.fetch
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    emVoo++
    maxEmVoo = Math.max(maxEmVoo, emVoo)
    try {
      await new Promise(r => setTimeout(r, 3))
      return await doFalso(alvo, req)
    } finally { emVoo-- }
  }) as typeof fetch
}
const instalarContas = (contas: ReturnType<typeof conta>[], dias: number[] = [1]) =>
  instalar(contas, Object.fromEntries(contas.map(c => [c.id, dias.map(d => pix(c.id, d))])))

/** Contas cujo extrato o sync pediu. */
const lidas = () => contasLidas(falso)
/** As contas na ordem em que o sync pediu o extrato delas. */
const ordemLida = () => ordemDeLeitura(falso)
const urlsAbertas = () => urlsAbertasDe(falso)

const sincronizar = (g: Pick<Grupo, 'grupoId' | 'contaId'>) => sincronizarPix({ id: g.grupoId, contaId: g.contaId })
const gravados = async (g: Pick<Grupo, 'grupoId'>) =>
  (await execRows(sql`select transacao_id from pix_recebimentos_mcp where grupo_id = ${g.grupoId} order by transacao_id`)).map(l => l.transacao_id as string)
// O execRows devolve a data como texto: vira Date aqui, num ponto só.
const comoData = (v: unknown) => (v == null ? null : new Date(v as string))
const marca = async (g: Pick<Grupo, 'grupoId'>, contaMcpai: string) =>
  comoData((await execRows(sql`select pix_lido_em from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${contaMcpai}`))[0].pix_lido_em)
const marcaDoGrupo = async (g: Pick<Grupo, 'grupoId'>) =>
  comoData((await execRows(sql`select ultima_sincronizacao from pix_mcp_sync_status where grupo_id = ${g.grupoId}`))[0]?.ultima_sincronizacao)
const PEDE_SIM = { despesa: false, pix: true, custo: '0' }
const salvar = (g: Pick<Grupo, 'grupoId' | 'usuario'>, contaMcpai: string, pedido: Record<string, unknown>) =>
  execRows(sql`select id from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${contaMcpai}`)
    .then(([l]) => salvarResposta({ grupoId: g.grupoId, linhaId: l.id as string, pedido, usuarioId: g.usuario }))
const recente = (d: Date | null | undefined) => !!d && Math.abs(Date.now() - d.getTime()) < 60_000

// ─── As contas que o PIX lê ──────────────────────────────────────────────────

test('E1 e E2: conta de titular fora do MOVA e conta sem titular, com "Sim" e sem id no Editar grupo, têm o PIX gravado no grupo', async () => {
  const g = await rede('g')
  await converter(g)
  const [fora, semTitular] = [novoId('fora'), novoId('sem')]
  await linha(g, fora, sim())
  await linha(g, semTitular, sim())
  instalarContas([conta(fora, { titular: cnpjDeTeste() }), conta(semTitular)])

  const r = await sincronizar(g)
  assert.deepEqual(r, { ok: true, contasPuladas: [] })
  assert.deepEqual(await gravados(g), [...ids(fora, 1), ...ids(semTitular, 1)].sort())
  assert.ok(recente(await marca(g, fora)) && recente(await marca(g, semTitular)))
})

test('conta de reserva do CNPJ do grupo com "Não" deixa de trazer PIX novo, e os que já entraram ficam', async () => {
  const g = await rede('g')
  await converter(g)
  const [reserva, recebe] = [novoId('reserva'), novoId('recebe')]
  await linha(g, reserva)
  await linha(g, recebe, sim())
  const antigo = `${reserva}-antigo`
  await db.insert(schema.pixRecebimentosMcp).values({ grupoId: g.grupoId, contaId: reserva, banco: 'Banco A', transacaoId: antigo, data: haDias(40), valor: '5.00' })
  instalarContas([conta(reserva, { titular: g.cnpj }), conta(recebe, { titular: g.cnpj })])

  await sincronizar(g)
  assert.deepEqual(lidas(), [recebe])
  assert.deepEqual(await gravados(g), [antigo, ...ids(recebe, 1)].sort())
})

const linhaDa = async (g: Pick<Grupo, 'grupoId'>, contaMcpai: string) =>
  (await execRows(sql`select banco, tipo, final, titular_documento, pix, despesa, respondido_em, ausente_desde, conta_id from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${contaMcpai}`))[0]

test('conta nova (sem resposta) e conta que a página ainda não leu (sem linha) ficam fora, mesmo com o CNPJ do grupo', async () => {
  const g = await rede('g')
  await converter(g)
  const [nova, semLinha, recebe] = [novoId('nova'), novoId('semlinha'), novoId('recebe')]
  await linha(g, nova, { respondidoEm: null })
  await linha(g, recebe, sim())
  instalarContas([conta(nova, { titular: g.cnpj }), conta(semLinha, { titular: g.cnpj }), conta(recebe)])

  await sincronizar(g)
  assert.deepEqual(lidas(), [recebe])
  assert.deepEqual(await gravados(g), ids(recebe, 1))
})

test('T6: o sync grava a lista do mcp.ai: anota a conta nova sem resposta, atualiza o que ela traz e reabre a que voltou com as respostas guardadas', async () => {
  const g = await rede('g')
  await converter(g)
  const [semLinha, recebe, voltou] = [novoId('semlinha'), novoId('recebe'), novoId('voltou')]
  await linha(g, recebe, sim({ banco: 'Banco Guardado', final: '9999' }))
  const antes = haDias(5)
  await linha(g, voltou, sim({ ausenteDesde: haDias(2), pixLidoEm: antes }))
  instalarContas([conta(semLinha, { titular: g.cnpj }), conta(recebe), conta(voltou)])

  await sincronizar(g)
  assert.deepEqual(await linhaDa(g, semLinha), {
    banco: 'Banco A', tipo: 'corrente', final: '3210', titular_documento: g.cnpj, pix: false, despesa: false, respondido_em: null, ausente_desde: null, conta_id: g.contaId,
  })
  assert.deepEqual([(await linhaDa(g, recebe)).banco, (await linhaDa(g, recebe)).final], ['Banco A', '3210'], 'o que a lista traz é regravado')
  const reaberta = await linhaDa(g, voltou)
  assert.deepEqual([reaberta.ausente_desde, reaberta.pix, reaberta.respondido_em !== null], [null, true, true], 'a que voltou é reaberta, com as respostas de antes')
  assert.deepEqual(lidas(), [recebe, voltou].sort(), 'a que voltou e tem "Sim" já é lida neste mesmo sync, desde a marca dela')
  assert.deepEqual(await gravados(g), [...ids(recebe, 1), ...ids(voltou, 1)].sort())
})

test('T6: a corrente e a poupança que a lista não traz são marcadas como sumidas (a data da 1ª falta fica); o cartão, que a lista do sync não lê, nunca', async () => {
  const g = await rede('g')
  await converter(g)
  const [sumiu, poupanca, cartao, jaSumida, recebe] = [novoId('sumiu'), novoId('poupanca'), novoId('cartao'), novoId('jasumida'), novoId('recebe')]
  const faltaDeAntes = haDias(7)
  await linha(g, sumiu, sim())
  await linha(g, poupanca, { tipo: 'poupanca' })
  await linha(g, cartao, sim({ tipo: 'cartao' }))
  await linha(g, jaSumida, sim({ ausenteDesde: faltaDeAntes }))
  await linha(g, recebe, sim())
  instalarContas([conta(recebe)])

  await sincronizar(g)
  const ausente = async (id: string) => comoData((await linhaDa(g, id)).ausente_desde)
  assert.ok(recente(await ausente(sumiu)), 'a corrente que não veio é marcada agora')
  assert.ok(recente(await ausente(poupanca)), 'a poupança é da lista BANK: também')
  assert.equal(await ausente(cartao), null, 'o cartão não está na lista do sync: não veio, mas não é falta')
  assert.equal((await ausente(jaSumida))?.getTime(), faltaDeAntes.getTime(), 'a data é a da primeira falta')
  assert.equal(await ausente(recebe), null)
  assert.deepEqual(lidas(), [recebe])
})

test('E21: lista que falha ou volta sem nenhuma conta bancária não marca ninguém como sumido nem anota conta nova', async () => {
  const g = await rede('g')
  await converter(g)
  const [guardada, semLinha] = [novoId('guardada'), novoId('semlinha')]
  await linha(g, guardada, sim())
  const viva = [conta(semLinha, { titular: g.cnpj })]
  // O teste grátis vencido do mcp.ai responde sem conta bancária e sem erro: sem a lista não dá para saber o que sumiu.
  const cenarios: CenarioMcpai[] = [{ contas: { BANK: viva }, lista: { BANK: { http: 500 } } }, { contas: { BANK: viva }, lista: { BANK: { recusa: 'sem acesso' } } }, { contas: { BANK: [] } }]
  for (const cenario of cenarios) {
    falso?.restaurar()
    falso = instalarMcpaiFalso(cenario)
    await sincronizar(g)
    assert.equal((await linhaDa(g, guardada)).ausente_desde, null, JSON.stringify(cenario))
    assert.equal(await linhaDa(g, semLinha), undefined, JSON.stringify(cenario))
  }
})

test('N2: a vista_em da anotação é a do começo da leitura da lista: uma leitura da página que começou depois dele não é descartada', async () => {
  const g = await rede('g')
  await converter(g)
  const [semLinha, recebe] = [novoId('semlinha'), novoId('recebe')]
  await linha(g, recebe, sim())
  instalarContas([conta(semLinha, { titular: g.cnpj }), conta(recebe)])
  // A lista do mcp.ai demora: a vista_em tem de ser a de antes dela, não a de depois.
  let pediuALista = new Date(0)
  const doFalso = globalThis.fetch
  globalThis.fetch = (async (alvo: string | URL | Request, req?: RequestInit) => {
    if ((JSON.parse(String(req?.body ?? '{}')) as { params?: { name?: string } }).params?.name === 'openfinance_list_accounts') {
      pediuALista = new Date()
      await new Promise(r => setTimeout(r, 40))
    }
    return doFalso(alvo, req)
  }) as typeof fetch

  await sincronizar(g)
  const vista = comoData((await execRows(sql`select vista_em from open_finance_contas where grupo_id = ${g.grupoId} and conta_mcpai = ${semLinha}`))[0].vista_em)!
  assert.ok(vista.getTime() <= pediuALista.getTime(), 'a vista_em é a do começo da lista')
  // A página começou a ler logo depois de o sync pedir a lista e grava depois da anotação: a leitura é mais nova que ela, então vale.
  const { guardarLeitura } = await import('./open-finance-contas')
  const { linhasDaLeitura } = await import('./open-finance-leitura')
  const lida = linhasDaLeitura([{ ...conta(recebe), tipo: 'BANK' }])
  assert.equal(lida.situacao, 'lida')
  const gravou = await guardarLeitura({ grupoId: g.grupoId, url: g.url!, linhas: lida.situacao === 'lida' ? lida.linhas : [], leituraEm: new Date(pediuALista.getTime() + 1) })
  assert.equal(gravou, true)
})

test('T6: id de conta fora do formato no mcp.ai não grava nada da lista e não derruba o sync', async () => {
  const g = await rede('g')
  await converter(g)
  const recebe = novoId('recebe')
  await linha(g, recebe, sim())
  instalarContas([conta('id com espaço'), conta(recebe)])

  assert.deepEqual(await sincronizar(g), { ok: true, contasPuladas: [] })
  assert.equal(await linhaDa(g, 'id com espaço'), undefined)
  assert.deepEqual(await gravados(g), ids(recebe, 1))
})

// A lista do mcp.ai é quem diz o tipo da conta (o sync o regrava): a que ela traz como poupança fica fora, guardada como poupança ou como corrente. O cartão guardado com "Sim" não
// vem na lista BANK e por isso não é lido: que a lista nunca o risca está no T6 da conta sumida.
test('poupança que a lista traz como poupança fica fora, guardada como poupança ou como corrente; o cartão guardado com "Sim" forjado, que a lista não traz, não é lido', async () => {
  const g = await rede('g')
  await converter(g)
  const [poupancaGuardada, poupancaAoVivo, cartao, recebe] = [novoId('p1'), novoId('p2'), novoId('c'), novoId('recebe')]
  await linha(g, poupancaGuardada, sim({ tipo: 'poupanca' }))
  await linha(g, poupancaAoVivo, sim())
  await linha(g, cartao, sim({ tipo: 'cartao' }))
  await linha(g, recebe, sim())
  instalarContas([conta(poupancaGuardada, { subtype: 'SAVINGS_ACCOUNT' }), conta(poupancaAoVivo, { subtype: 'SAVINGS_ACCOUNT' }), conta(recebe)])

  await sincronizar(g)
  assert.deepEqual(lidas(), [recebe])
  assert.deepEqual(await gravados(g), ids(recebe, 1))
})

// T6 (revê a T5 do PR5): o tipo guardado não protege a conta da leitura de hoje. Poupança só tem "Sim" se foi forjada no banco (o servidor a recusa) ou se era corrente antes; se a lista a traz
// como corrente, o sync a regrava como corrente (a mesma gravação da página) e lê o "Sim" dela.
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

test('E10: conta de titular de loja de outra Rede fica fora com "Sim" forjado no banco e id no Editar grupo, e nada dela sai na resposta nem no log', async () => {
  const outra = await rede('outra')
  const g = await rede('g')
  await converter(g)
  const [guardado, aoVivo, legitima] = [novoId('guardado'), novoId('aovivo'), novoId('legitima')]
  await db.execute(sql`update grupos set mcpai_contas_pix_ids = ${sql.param([guardado, aoVivo])}::text[] where id = ${g.grupoId}`)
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

test('conta que sumiu da URL (ausente_desde) com "Sim" fica fora, e a marca dela não anda', async () => {
  const g = await rede('g')
  await converter(g)
  const [sumida, recebe] = [novoId('sumida'), novoId('recebe')]
  const antes = haDias(5)
  const falta = haDias(2)
  await linha(g, sumida, sim({ ausenteDesde: falta, pixLidoEm: antes }))
  await linha(g, recebe, sim())
  // Com o CNPJ do grupo, o jeito de hoje a leria: a resposta "sumiu" é que a deixa fora. Ela segue fora da lista do mcp.ai.
  instalarContas([conta(recebe)])

  await sincronizar(g)
  assert.deepEqual(lidas(), [recebe])
  assert.deepEqual(await gravados(g), ids(recebe, 1))
  assert.equal((await marca(g, sumida))?.getTime(), antes.getTime())
  assert.equal(comoData((await linhaDa(g, sumida)).ausente_desde)?.getTime(), falta.getTime())
})

test('banco da lista fixa de "fora do PIX" respondido "Sim" entra: no caminho novo a lista fixa não vale', async () => {
  const g = await rede('g')
  await converter(g)
  const lista = mcpai.BANCOS_FORA_DO_PIX_POR_CNPJ
  lista[g.cnpj] = ['Banco da Lista']
  try {
    const x = novoId('x')
    await linha(g, x, sim({ banco: 'Banco da Lista' }))
    instalarContas([conta(x, { bank: 'Banco da Lista', titular: g.cnpj })])

    await sincronizar(g)
    assert.deepEqual(await gravados(g), ids(x, 1))
  } finally {
    delete lista[g.cnpj]
  }
})

// ─── A janela de cada conta ──────────────────────────────────────────────────

test('conta que volta de "Não" para "Sim" pelo Salvar lê o histórico dela, mesmo com PIX mais velho que o último sync do grupo', async () => {
  const g = await rede('g')
  await converter(g)
  await marcarGrupo(g, haDias(3))
  const x = novoId('x')
  await linha(g, x, { pixLidoEm: haDias(3) })
  await salvar(g, x, PEDE_SIM)
  assert.equal(await marca(g, x), null)
  instalarContas([conta(x)], [90, 40, 1])

  await sincronizar(g)
  assert.deepEqual(await gravados(g), ids(x, 1, 40, 90).sort())
  assert.ok(recente(await marca(g, x)))
})

test('conta já marcada lê a janela da marca: o PIX anterior à marca menos 30 dias não é gravado', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim({ pixLidoEm: haDias(20) }))
  instalarContas([conta(x)], [60, 40, 1])

  await sincronizar(g)
  assert.deepEqual(await gravados(g), ids(x, 1, 40).sort())
  assert.ok(recente(await marca(g, x)))
})

test('cada conta tem a janela da sua marca: a nova lê o histórico enquanto a marcada lê só a margem', async () => {
  const g = await rede('g')
  await converter(g)
  const [marcada, nova] = [novoId('marcada'), novoId('nova')]
  await linha(g, marcada, sim({ pixLidoEm: haDias(20) }))
  await linha(g, nova, sim())
  instalarContas([conta(marcada), conta(nova)], [60, 1])

  await sincronizar(g)
  assert.deepEqual(await gravados(g), [...ids(marcada, 1), ...ids(nova, 1, 60)].sort())
})

test('conversão no meio do mês: a 1ª sincronização nova grava o mesmo PIX que a de hoje gravaria, sem buraco e sem linha a mais', async () => {
  const g = await rede('g')
  const marcaDoGrupoAntes = haDias(15)
  await marcarGrupo(g, marcaDoGrupoAntes)
  const x = novoId('x')
  instalarContas([conta(x, { titular: g.cnpj })], [60, 40, 20, 1])
  // O que o sync de hoje leria neste grupo, antes da conversão: da marca do grupo menos a margem, pelo CNPJ do grupo.
  const hoje = await mcpai.buscarPixRecebidos(sync.desdeDoSync(marcaDoGrupoAntes, sync.MARGEM_SYNC_DIAS, sync.HISTORICO_DESDE), new Date(), { id: g.grupoId, cnpj: g.cnpj })
  assert.ok(hoje.ok)
  const esperado = hoje.transacoes.map(t => t.transacaoId).sort()
  assert.deepEqual(esperado, ids(x, 1, 20, 40).sort(), 'o PIX de 60 dias fica fora da janela de hoje')

  const convertido = await converterGrupo({ grupoId: g.grupoId, usuarioId: g.usuario })
  assert.equal(convertido.ok, true)
  assert.equal((await marca(g, x))?.getTime(), marcaDoGrupoAntes.getTime(), 'a conta que fica "Sim" herda a marca do grupo')
  await sincronizar(g)
  assert.deepEqual(await gravados(g), esperado)
})

test('PIX já gravado pela regra de hoje e lido de novo continua uma linha só, com o que a conciliação gravou', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  await db.insert(schema.pixRecebimentosMcp).values({
    grupoId: g.grupoId, contaId: x, banco: 'Banco A', transacaoId: ids(x, 1)[0], data: haDias(1), valor: '9.90', valorBruto: '10.00', custoPix: '0.10', lancadoEm: haDias(1),
  })
  instalarContas([conta(x)])

  await sincronizar(g)
  const linhas = await execRows(sql`select valor::text, valor_bruto::text, custo_pix::text, lancado_em is not null as lancado from pix_recebimentos_mcp where grupo_id = ${g.grupoId}`)
  assert.deepEqual(linhas, [{ valor: '9.90', valor_bruto: '10.00', custo_pix: '0.10', lancado: true }])
})

test('conta pulada (o mcp.ai não respondeu): sem marca nela e sem avançar a do grupo; as outras seguem marcadas', async () => {
  const g = await rede('g')
  await converter(g)
  const antigaDoGrupo = haDias(2)
  await marcarGrupo(g, antigaDoGrupo)
  const [boa, pulada] = [novoId('boa'), novoId('pulada')]
  await linha(g, boa, sim())
  await linha(g, pulada, sim({ banco: 'Banco Pulado' }))
  instalar([conta(boa), conta(pulada, { bank: 'Banco Pulado' })], { [boa]: [pix(boa, 1)], [pulada]: [] }, { puladas: [pulada] })

  const r = await sincronizar(g)
  assert.deepEqual(r, { ok: true, contasPuladas: ['Banco Pulado'] })
  assert.ok(recente(await marca(g, boa)))
  assert.equal(await marca(g, pulada), null)
  assert.equal((await marcaDoGrupo(g))?.getTime(), antigaDoGrupo.getTime())
})

test('sync completo avança a marca do grupo (o cache de 10 minutos da tela)', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  instalarContas([conta(x)])
  assert.equal(await marcaDoGrupo(g), null)

  await sincronizar(g)
  assert.ok(recente(await marcaDoGrupo(g)))
})

test('Salvar durante a leitura que zera a marca de uma conta que voltou a "Sim" não é desfeito pela gravação da marca', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim({ pixLidoEm: haDias(3) }))
  // Enquanto o extrato é lido: o admin responde "Não" e "Sim" de novo (a marca zera e a resposta ganha a hora de agora).
  instalar([conta(x)], { [x]: [pix(x, 1)] }, {
    aoLerExtrato: async () => {
      await salvar(g, x, { despesa: false, pix: false })
      await salvar(g, x, PEDE_SIM)
    },
  })

  await sincronizar(g)
  assert.equal(await marca(g, x), null, 'a próxima leitura da conta recomeça do histórico')
})

// ─── Cada conta é gravada e marcada na hora; erro do banco não chega à tela ──────────────────────────────

test('C2: a conta lida inteira fica gravada e marcada antes da próxima; se a 2ª falha, a 1ª segue gravada e marcada, a 2ª não, e a marca do grupo não anda', async () => {
  const g = await rede('g')
  await converter(g)
  const antigaDoGrupo = haDias(2)
  await marcarGrupo(g, antigaDoGrupo)
  const [primeira, segunda] = [novoId('primeira'), novoId('segunda')]
  const marcaDaSegunda = haDias(3)
  await linha(g, primeira, sim({ pixLidoEm: haDias(10) }))
  await linha(g, segunda, sim({ pixLidoEm: marcaDaSegunda }))
  instalar([conta(segunda), conta(primeira)], { [primeira]: [pix(primeira, 1)], [segunda]: [pix(segunda, 1)] }, { falhas: [segunda] })

  const r = await sincronizar(g)
  assert.equal(r.ok, false)
  assert.deepEqual(ordemLida(), [primeira, segunda])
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
})

test('C2: as contas são lidas da marca mais antiga para a mais nova, e a sem marca (a que lê o histórico) por último', async () => {
  const g = await rede('g')
  await converter(g)
  const [semMarca, recente_, antiga] = [novoId('sem-marca'), novoId('recente'), novoId('antiga')]
  await linha(g, semMarca, sim())
  await linha(g, recente_, sim({ pixLidoEm: haDias(2) }))
  await linha(g, antiga, sim({ pixLidoEm: haDias(9) }))
  // A lista do mcp.ai vem noutra ordem: a leitura não a segue.
  instalarContas([conta(semMarca), conta(recente_), conta(antiga)])

  await sincronizar(g)
  assert.deepEqual(ordemLida(), [antiga, recente_, semMarca])
})

test('C2: a conta sem marca que não termina de ler não segura as que já estão em dia: elas ficam gravadas e marcadas', async () => {
  const g = await rede('g')
  await converter(g)
  const [emDia, historico] = [novoId('em-dia'), novoId('historico')]
  await linha(g, emDia, sim({ pixLidoEm: haDias(1) }))
  await linha(g, historico, sim())
  instalar([conta(historico), conta(emDia)], { [emDia]: [pix(emDia, 1)], [historico]: [pix(historico, 1)] }, { falhas: [historico] })

  assert.equal((await sincronizar(g)).ok, false)
  assert.deepEqual(await gravados(g), ids(emDia, 1))
  assert.ok(recente(await marca(g, emDia)))
  assert.equal(await marca(g, historico), null)
})

const FRASE_CONTAS = 'Erro ao ler as contas do grupo'
const FRASE_GRAVACAO = 'Erro ao gravar o PIX do grupo'
const vistoPor = (r: unknown) => JSON.stringify([r, logs.map(m => m.mock.calls.map(c => c.arguments))])

test('C1: falha do banco ao escolher as contas volta como uma frase só: a resposta e o log não levam SQL, id de conta nem titular', async () => {
  const g = await rede('g')
  await converter(g)
  const [semLinha, recebe] = [novoId('semlinha'), novoId('recebe')]
  await linha(g, recebe, sim())
  instalarContas([conta(semLinha, { titular: g.cnpj }), conta(recebe)])
  // O banco recusa justo a gravação da conta nova na lista (T6), que leva o id da conta e o titular nos parâmetros do INSERT.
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

test('C1: falha do banco ao gravar o PIX de uma conta volta como uma frase só, sem SQL, id de lançamento nem pagador, e a marca dela não anda', async () => {
  const g = await rede('g')
  await converter(g)
  const x = novoId('x')
  await linha(g, x, sim())
  instalar([conta(x)], { [x]: [{ ...pix(x, 1), paymentData: { payer: 'Pagador Sintetico de Teste' } }] })
  const desfazer = await falharInsertQuando(db, 'pix_recebimentos_mcp', `new.conta_id = '${x}'`)
  try {
    const r = await sincronizar(g)
    assert.deepEqual(r, { ok: false, erro: FRASE_GRAVACAO })
    const visto = vistoPor(r)
    for (const segredo of ['Failed query', 'insert into', x, ids(x, 1)[0], 'Pagador Sintetico', MENSAGEM_DA_FALHA]) assert.equal(visto.includes(segredo), false, `a resposta e o log não levam: ${segredo}`)
  } finally {
    await desfazer()
  }
  assert.equal(await marca(g, x), null)
  assert.equal(await marcaDoGrupo(g), null)
})

// ─── Uma conta por vez, e o jeito de hoje ────────────────────────────────────

test('o caminho novo lê uma conta por vez; o jeito de hoje segue lendo em paralelo', async () => {
  const g = await rede('g')
  await converter(g)
  const [a, b] = [novoId('a'), novoId('b')]
  await linha(g, a, sim())
  await linha(g, b, sim())
  instalarContas([conta(a), conta(b)])
  await sincronizar(g)
  assert.deepEqual(lidas(), [a, b].sort())
  assert.equal(maxEmVoo, 1)

  falso!.restaurar()
  maxEmVoo = 0
  const h = await rede('h')
  instalarContas([conta(novoId('c'), { titular: h.cnpj }), conta(novoId('d'), { titular: h.cnpj })])
  await sincronizar(h)
  assert.equal(maxEmVoo, 2, 'grupo sem conversão: as contas seguem em paralelo')
})

test('E22: chave desligada, ou ligada sem conversão, o PIX é o de hoje (CNPJ do grupo, janela do grupo) e as marcas por conta não se mexem', async () => {
  const marcaVelha = haDias(9)
  const hojeLido = async (g: Grupo, reserva: string, outra: string) => {
    // A marca do grupo é de 20 dias (janela de 50): o PIX de 40 dias entra e o de 60 não. Com a marca da conta (9 dias, janela de 39) o de 40 ficaria de fora.
    await marcarGrupo(g, haDias(20))
    instalarContas([conta(reserva, { titular: g.cnpj }), conta(outra)], [60, 40, 1])
    await sincronizar(g)
    // Só a conta do CNPJ do grupo é lida, mesmo com a resposta "Não" nela e "Sim" na outra.
    assert.deepEqual(lidas(), [reserva])
    assert.deepEqual(await gravados(g), ids(reserva, 1, 40).sort())
    falso!.restaurar()
  }

  const desligada = await rede('desligada')
  await converter(desligada)
  const [r1, o1] = [novoId('reserva'), novoId('outra')]
  await linha(desligada, r1, { pixLidoEm: marcaVelha })
  await linha(desligada, o1, sim({ pixLidoEm: marcaVelha }))
  await desligarLiberacao(db, CHAVE)
  await hojeLido(desligada, r1, o1)
  assert.equal((await marca(desligada, r1))?.getTime(), marcaVelha.getTime())
  assert.equal((await marca(desligada, o1))?.getTime(), marcaVelha.getTime())

  await ligarLiberacao(db, CHAVE, 'todos')
  const semConversao = await rede('semconversao')
  const [r2, o2] = [novoId('reserva'), novoId('outra')]
  await linha(semConversao, r2, { pixLidoEm: marcaVelha })
  await linha(semConversao, o2, sim({ pixLidoEm: marcaVelha }))
  await hojeLido(semConversao, r2, o2)
  assert.equal((await marca(semConversao, r2))?.getTime(), marcaVelha.getTime())
  assert.equal((await marca(semConversao, o2))?.getTime(), marcaVelha.getTime())
})

test('grupo convertido sem URL própria volta ao jeito de hoje (a conexão global só vale pelo CNPJ do grupo)', async () => {
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  const g = await rede('g', { url: null })
  await converter(g)
  const [reserva, outra] = [novoId('reserva'), novoId('outra')]
  await linha(g, reserva)
  await linha(g, outra, sim())
  instalarContas([conta(reserva, { titular: g.cnpj }), conta(outra)])

  await sincronizar(g)
  assert.deepEqual(urlsAbertas(), [GLOBAL])
  assert.deepEqual(lidas(), [reserva])
  assert.equal(await marca(g, reserva), null)
})

test('U1: a URL própria sai do grupo logo depois de lida: a leitura segue por ela e a global (de outra empresa) nunca é aberta', async () => {
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  const g = await rede('g')
  await converter(g)
  const [recebe, semLinha] = [novoId('recebe'), novoId('semlinha')]
  await linha(g, recebe, sim())
  instalarContas([conta(recebe), conta(semLinha)])
  depoisDaLeituraDaCredencial = () => db.execute(sql`update grupos set mcpai_endpoint_url = null where id = ${g.grupoId}`).then(() => {})

  assert.deepEqual(await sincronizar(g), { ok: true, contasPuladas: [] })
  assert.equal(depoisDaLeituraDaCredencial, undefined, 'a URL foi mesmo tirada no meio da sincronização')
  assert.deepEqual(urlsAbertas(), [g.url], 'só a URL própria, a que foi lida; a global nunca')
  assert.deepEqual(await gravados(g), ids(recebe, 1))
  assert.equal(await linhaDa(g, semLinha), undefined, 'a lista lida pela URL que saiu do grupo não é gravada: o sync não anota a conta nova')
})

test('U1: a leitura do caminho novo usa a credencial que recebe e não relê a do grupo: sem URL própria no banco, a global não é aberta', async () => {
  process.env.MCPAI_ENDPOINT_URL = GLOBAL
  const g = await rede('g', { url: null })
  const x = novoId('x')
  instalarContas([conta(x)])
  const lidas = new Map<string, number>()

  const r = await mcpai.buscarPixRecebidos(sync.HISTORICO_DESDE, new Date(), { id: g.grupoId, cnpj: '' }, {
    url: URL_PROPRIA,
    escolher: async vivas => new Map(vivas.map(v => [v.id, haDias(30)])),
    aoLer: async (contaMcpai, transacoes) => { lidas.set(contaMcpai, transacoes.length) },
  })
  assert.equal(r.ok, true)
  assert.deepEqual(urlsAbertas(), [URL_PROPRIA])
  assert.deepEqual([...lidas], [[x, 1]])
})

// ─── O Salvar e a marca ──────────────────────────────────────────────────────

test('o Salvar zera a marca só quando o PIX vai de "Não" para "Sim"', async () => {
  const g = await rede('g')
  await converter(g)
  const [naoParaSim, simParaSim, simParaNao] = [novoId('a'), novoId('b'), novoId('c')]
  const antes = haDias(4)
  await linha(g, naoParaSim, { pixLidoEm: antes })
  await linha(g, simParaSim, sim({ pixLidoEm: antes }))
  await linha(g, simParaNao, sim({ pixLidoEm: antes }))

  await salvar(g, naoParaSim, PEDE_SIM)
  await salvar(g, simParaSim, { despesa: false, pix: true, custo: '0,20' })
  await salvar(g, simParaNao, { despesa: false, pix: false })
  assert.equal(await marca(g, naoParaSim), null)
  assert.equal((await marca(g, simParaSim))?.getTime(), antes.getTime())
  assert.equal((await marca(g, simParaNao))?.getTime(), antes.getTime())
})

// ─── Isolamento entre grupos e Contas ────────────────────────────────────────

test('a linha da mesma conta do mcp.ai em outra Conta não é lida nem muda: a marca e a resposta de cada grupo são só dele', async () => {
  const g = await rede('g')
  const h = await rede('h')
  await converter(g)
  await converter(h)
  const [compartilhada, soDoOutro] = [novoId('comp'), novoId('so-do-outro')]
  const marcaDoOutro = haDias(7)
  await linha(g, compartilhada, sim())
  await linha(h, compartilhada, { pixLidoEm: marcaDoOutro })
  // `soDoOutro` só tem "Sim" na linha de H: G a vê ao vivo (CNPJ do grupo), mas não tem resposta dela.
  await linha(h, soDoOutro, sim({ pixLidoEm: marcaDoOutro }))
  instalarContas([conta(compartilhada, { titular: g.cnpj }), conta(soDoOutro, { titular: g.cnpj })])

  await sincronizar(g)
  assert.deepEqual(lidas(), [compartilhada])
  assert.ok(recente(await marca(g, compartilhada)))
  assert.equal((await marca(h, compartilhada))?.getTime(), marcaDoOutro.getTime())
  assert.equal((await marca(h, soDoOutro))?.getTime(), marcaDoOutro.getTime())
  assert.deepEqual(await gravados(h), [])
  // G anotou a conta que só H respondeu, como linha dele e da Conta dele, sem resposta; a linha de H não mudou.
  assert.deepEqual(await linhaDa(g, soDoOutro), { banco: 'Banco A', tipo: 'corrente', final: '3210', titular_documento: g.cnpj, pix: false, despesa: false, respondido_em: null, ausente_desde: null, conta_id: g.contaId })
  assert.equal((await linhaDa(h, soDoOutro)).pix, true)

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

test('a mesma conta com "Sim" em dois grupos é barrada pelo banco; o legado (já nos dois) lê nos dois e o PIX fica no grupo que sincronizou primeiro', async () => {
  const g1 = await rede('g1')
  const g2 = await outroGrupo(g1, 'g2')
  await converter(g1)
  await converter(g2)
  const x = novoId('x')
  await linha(g1, x, sim({ legadoPix: true }))
  await linha(g2, x, sim({ legadoPix: true }))
  instalarContas([conta(x)])

  await sincronizar(g1)
  await sincronizar(g2)
  assert.deepEqual(urlsAbertas().length, 2, 'os dois grupos leem a conta, cada um pela sua URL')
  assert.deepEqual(await gravados(g1), ids(x, 1))
  assert.deepEqual(await gravados(g2), [])

  // Sem o legado, o segundo "Sim" é recusado pelo índice parcial da 0249.
  const y = novoId('y')
  await linha(g1, y, sim())
  await assert.rejects(linha(g2, y, sim()), (e: unknown) => (e as { cause?: { code?: string } }).cause?.code === '23505')
})
