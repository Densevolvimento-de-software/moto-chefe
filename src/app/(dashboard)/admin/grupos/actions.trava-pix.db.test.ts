// Teste de banco (#634, PR5b): o Editar grupo não deixa liberar no PIX, pelos IDs, uma conta (ou a conexão dela) que OUTRO grupo já tem em "Sim".
// Fronteira simulada: quem está logado, next/cache e a rede (nenhuma chamada sai: o fetch daqui quebra; só as corridas com a conversão instalam o
// mcp.ai falso, e o devolvem). Grupo, Rede, respostas por conta, cifra da URL e a transação rodam no Postgres descartável; o pedido vai pela Server
// Action, como o navegador o mandaria. As corridas com o Salvar "Sim" de G e com a conversão de G (no fim do arquivo) usam uma segunda conexão
// para pôr os dois pedidos numa ordem certa, sem depender do tempo.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'
import { instalarMcpaiFalso } from '@/test/mcpai-falso'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { converterGrupoNaBase } from '@/test/open-finance-sync-semente'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { cifrar } from '@/lib/cripto'
import { CHAVE_OPEN_FINANCE_POR_CONTA } from '@/lib/liberacao-gradual-lista'
import { fraseDaTrava } from '@/lib/open-finance-por-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

const PREFIXO = 'OFEDT'
const FRASE_SO_ADMIN_GERAL = 'Acesso restrito ao Admin Geral'

let sessao: Record<string, unknown> = {}
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let acoes: typeof import('./actions')
let salvarResposta: typeof import('@/lib/open-finance-respostas')['salvarResposta']
let converterGrupo: typeof import('@/lib/open-finance-conversao-gravacao')['converterGrupo']
let CHAVE_DA_TRAVA_SIM_X_IDS: typeof import('@/lib/open-finance-respostas')['CHAVE_DA_TRAVA_SIM_X_IDS']
const fetchOriginal = globalThis.fetch
// Desde o PR10a o Editar grupo de um grupo convertido depende da chave open_finance_por_conta, que outros arquivos do `test:db` ligam para todos: o arquivo
// inteiro segura a trava da liberação, com a chave desligada, e só os testes que precisam dela a ligam (`comAChaveLigada`).
let soltarTrava: () => Promise<void>
before(async () => {
  globalThis.fetch = (async () => { throw new Error('o Editar grupo não fala com a rede neste teste') }) as typeof fetch
  ;({ db, execRows } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  await desligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA)
  schema = await import('@/lib/db/schema')
  acoes = await import('./actions')
  ;({ salvarResposta, CHAVE_DA_TRAVA_SIM_X_IDS } = await import('@/lib/open-finance-respostas'))
  ;({ converterGrupo } = await import('@/lib/open-finance-conversao-gravacao'))
})
beforeEach(() => { sessao = {} })

const contaIds: string[] = []
after(async () => {
  globalThis.fetch = fetchOriginal
  for (const m of mocks) m.restore()
  if (contaIds.length > 0) {
    // O Salvar das corridas grava log e aponta para o grupo sem cascata.
    await db.execute(sql`delete from log_acoes where grupo_id in (select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava?.()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Rede = Base & { adminId: string; auxId: string; grupoNome: string; redeNome: string }
/** Uma Rede (Conta) nova, com um grupo que já tem a URL própria do mcp.ai (sem ela o Editar grupo recusa os IDs), um Admin Geral e um aux_adm. O nome do grupo não contém o da Rede. */
async function semearRede(rotulo: string): Promise<Rede> {
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() })
  contaIds.push(base.contaId)
  const grupoNome = `Grupo ${randomUUID().slice(0, 8)}`
  await db.execute(sql`update grupos set nome = ${grupoNome}, mcpai_endpoint_url = ${cifrar(`https://api.mcp.ai/ficticia/${randomUUID()}`)} where id = ${base.grupoId}`)
  const adminId = await semearUsuario(db, base, { papel: 'admin_geral', comConta: true })
  const auxId = await semearUsuario(db, base, { papel: 'aux_adm', comConta: true })
  return { ...base, adminId, auxId, grupoNome, redeNome: base.nome }
}
/** Outro grupo na mesma Rede. */
async function semearOutroGrupo(rede: Rede, nome = `Grupo ${randomUUID().slice(0, 8)}`) {
  const [g] = await db.insert(schema.grupos).values({ contaId: rede.contaId, nome, cnpj: cnpjDeTeste() }).returning({ id: schema.grupos.id })
  return { contaId: rede.contaId, grupoId: g.id, nome }
}

type Semente = Partial<typeof schema.openFinanceContas.$inferInsert>
const VISTA = new Date('2026-12-01T12:00:00Z')
const RESPONDIDA_EM = new Date('2026-12-02T12:00:00Z')
/** Uma linha de `open_finance_contas`: conta corrente presente. A resposta exige `respondido_em`. */
async function linha(g: { grupoId: string; contaId: string }, contaMcpai: string, o: Semente = {}) {
  await db.insert(schema.openFinanceContas).values({
    contaId: g.contaId, grupoId: g.grupoId, contaMcpai, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: VISTA, respondidoEm: RESPONDIDA_EM, ...o,
  })
}
/** O grupo já convertido e com "Sim" no PIX da conta: o outro grupo que trava. */
async function comSimNoPix(g: { grupoId: string; contaId: string }, contaMcpai: string, o: Semente = {}) {
  await db.insert(schema.openFinanceConversoes).values({ grupoId: g.grupoId, conferencia: {} }).onConflictDoNothing()
  await linha(g, contaMcpai, { pix: true, ...o })
}
const nova = () => `conta-${randomUUID()}`

const comoAdmin = (r: { adminId: string }) => { sessao = { id: r.adminId, papel: 'admin_geral' } }
/** O Editar grupo como a tela o manda: o nome atual, os IDs como texto e o que mais o caso pedir. */
const editar = (grupoId: string, extra: Record<string, unknown>) =>
  acoes.editarGrupoAction(grupoId, { nome: 'Nome atual', ativo: true, cnpjs: [], ...extra })
const idsDoGrupo = async (grupoId: string) => (await execRows(sql`select mcpai_contas_pix_ids as ids from grupos where id = ${grupoId}`))[0].ids as string[]
const nomeDoGrupo = async (grupoId: string) => (await execRows(sql`select nome from grupos where id = ${grupoId}`))[0].nome as string
const guardarIds = (grupoId: string, ids: string[]) => db.execute(sql`update grupos set mcpai_contas_pix_ids = ${sql.param(ids)}::text[] where id = ${grupoId}`)
const recusa = (erro: string) => ({ ok: false, erro })

test('liberar no PIX o ID de uma conta que outro grupo da mesma Rede tem em "Sim": a frase da trava com o nome dele, e nada do pedido grava', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const conta = nova()
  await comSimNoPix(g, conta)
  comoAdmin(h)

  assert.deepEqual(await editar(h.grupoId, { nome: 'Nome que não grava', mcpaiContasPix: conta }), recusa(fraseDaTrava('pix', g.nome)))
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
  assert.equal(await nomeDoGrupo(h.grupoId), h.grupoNome)
})

test('liberar o ID da conexão (a credencial) de uma conta que outro grupo tem em "Sim": mesma recusa; a conexão só abre conta corrente', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const conexao = `conexao-${randomUUID()}`
  await comSimNoPix(g, nova(), { itemMcpai: conexao })
  const soPoupanca = `conexao-${randomUUID()}`
  // "Sim" que o Salvar nunca grava numa poupança (forjado no banco): a conexão não abre poupança, então não há o que travar.
  await comSimNoPix(g, nova(), { itemMcpai: soPoupanca, tipo: 'poupanca' })
  comoAdmin(h)

  assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: soPoupanca }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsDoGrupo(h.grupoId), [soPoupanca])
  assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: `${soPoupanca}, ${conexao}` }), recusa(fraseDaTrava('pix', g.nome)))
  assert.deepEqual(await idsDoGrupo(h.grupoId), [soPoupanca])
})

test('a conta com "Sim" é de outra Rede: recusa com o nome do grupo dela e nunca o da Rede; nada grava', async () => {
  const h = await semearRede('h')
  const outra = await semearRede('outra')
  const conta = nova()
  const conexao = `conexao-${randomUUID()}`
  await comSimNoPix(outra, conta, { itemMcpai: conexao })
  comoAdmin(h)

  for (const id of [conta, conexao]) {
    const r = await editar(h.grupoId, { mcpaiContasPix: id })
    assert.deepEqual(r, recusa(fraseDaTrava('pix', outra.grupoNome)))
    assert.equal(JSON.stringify(r).includes(outra.redeNome), false)
  }
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
})

test('sem trava: "Não" no outro grupo, conta sem linha, "Sim" legado, "Sim" do próprio grupo e "Sim" só em Despesas deixam gravar', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const [comNao, semLinha, legado, doProprio, soDespesa] = [nova(), nova(), nova(), nova(), nova()]
  await linha(g, comNao, { pix: false })
  await comSimNoPix(g, legado, { legadoPix: true })
  await linha(g, soDespesa, { despesa: true })
  await comSimNoPix(h, doProprio)
  comoAdmin(h)

  const ids = [comNao, semLinha, legado, doProprio, soDespesa]
  assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: ids.join(', ') }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsDoGrupo(h.grupoId), ids)
})

test('um ID recusado derruba o Salvar inteiro, mesmo com outro ID livre na lista e o nome novo', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const [livre, travada] = [nova(), nova()]
  await comSimNoPix(g, travada)
  comoAdmin(h)

  assert.deepEqual(await editar(h.grupoId, { nome: 'Nome que não grava', mcpaiContasPix: `${livre}, ${travada}` }), recusa(fraseDaTrava('pix', g.nome)))
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
  assert.equal(await nomeDoGrupo(h.grupoId), h.grupoNome)
})

test('o ID que o grupo já tinha não trava o Salvar (a tela manda a lista inteira a cada Salvar); ID novo trava, e apagar e pôr de volta também', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const [antiga, nova2] = [nova(), nova()]
  // O grupo H já lia a conta `antiga`; depois G respondeu "Sim" nela (H, convertido, respondeu "Não"): o ID segue guardado em H.
  await guardarIds(h.grupoId, [antiga])
  await comSimNoPix(g, antiga)
  await comSimNoPix(g, nova2)
  comoAdmin(h)

  assert.deepEqual(await editar(h.grupoId, { nome: 'Só o nome mudou', mcpaiContasPix: antiga }), { ok: true, dados: { aviso: null } })
  assert.equal(await nomeDoGrupo(h.grupoId), 'Só o nome mudou')
  assert.deepEqual(await idsDoGrupo(h.grupoId), [antiga])

  assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: `${antiga}, ${nova2}` }), recusa(fraseDaTrava('pix', g.nome)))
  assert.deepEqual(await idsDoGrupo(h.grupoId), [antiga])

  assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: '' }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
  assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: antiga }), recusa(fraseDaTrava('pix', g.nome)))
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
})

test('duas contas travadas por grupos diferentes: a frase leva sempre o nome que vem primeiro em ordem alfabética, qualquer que seja a ordem dos IDs', async () => {
  const h = await semearRede('h')
  const marca = randomUUID().slice(0, 8)
  const [b, a] = [await semearOutroGrupo(h, `Grupo B ${marca}`), await semearOutroGrupo(h, `Grupo A ${marca}`)]
  const [contaDeB, contaDeA] = [`conta-a-${marca}`, `conta-z-${marca}`]
  await comSimNoPix(b, contaDeB)
  await comSimNoPix(a, contaDeA)
  comoAdmin(h)

  for (const ids of [[contaDeB, contaDeA], [contaDeA, contaDeB]]) {
    assert.deepEqual(await editar(h.grupoId, { mcpaiContasPix: ids.join(', ') }), recusa(fraseDaTrava('pix', a.nome)))
  }
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
})

test('pedido sem o campo dos IDs não confere nada e não mexe na lista guardada', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const guardada = nova()
  await guardarIds(h.grupoId, [guardada])
  await comSimNoPix(g, guardada)
  comoAdmin(h)

  assert.deepEqual(await editar(h.grupoId, { nome: 'Só o nome mudou' }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsDoGrupo(h.grupoId), [guardada])
})

test('pedido forjado: quem não é Admin Geral recebe a recusa de papel, sem o nome do outro grupo', async () => {
  const h = await semearRede('h')
  const g = await semearOutroGrupo(h)
  const conta = nova()
  await comSimNoPix(g, conta)

  for (const papel of ['aux_adm', 'admin_socio', 'admin_rede']) {
    sessao = { id: h.auxId, papel }
    const r = await editar(h.grupoId, { mcpaiContasPix: conta })
    assert.deepEqual(r, recusa(FRASE_SO_ADMIN_GERAL))
  }
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
})

// ─── Corrida: o Editar grupo de H (ID novo) x o Salvar "Sim" de G na mesma conta ───────────────────────────────────────────────
// Cada lado só olha o que o outro já confirmou: sem uma tranca comum, os dois passam pela conferência juntos e a conta fica na lista de H
// e em "Sim" em G (o PIX dividido que a trava existe para impedir). Aqui H é da mesma Rede de G e ainda não foi convertido: é o caso em que o
// Salvar de G confere os IDs guardados de H (T3 da 4d). Uma sessão à parte trava uma linha que só o 2º passo do pedido grava, para o 1º pedido
// já ter passado pela conferência quando o outro chega.

const PEDE_SIM_NO_PIX = { despesa: false, despesaDesde: '', pix: true, custo: '' }
const PEDE_SO_NAO = { despesa: false, despesaDesde: '', pix: false, custo: '' }

/** G (convertido, com uma conta nova no Open Finance) e H (da mesma Rede, com URL própria e sem conversão). */
async function semearGeH() {
  const g = await semearRede('g')
  await db.insert(schema.openFinanceConversoes).values({ grupoId: g.grupoId, conferencia: {} })
  const h = await semearOutroGrupo(g)
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(`https://api.mcp.ai/ficticia/${randomUUID()}`)} where id = ${h.grupoId}`)
  const conta = nova()
  const [l] = await db.insert(schema.openFinanceContas).values({ contaId: g.contaId, grupoId: g.grupoId, contaMcpai: conta, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: VISTA }).returning({ id: schema.openFinanceContas.id })
  return { g, h, conta, linhaG: l.id }
}
const salvarDeG = (g: Rede, linhaId: string, pedido: unknown = PEDE_SIM_NO_PIX) =>
  salvarResposta({ grupoId: g.grupoId, linhaId, pedido, usuarioId: g.adminId }).then(() => null, (e: unknown) => e)
const pixDaLinha = async (linhaId: string) => (await execRows(sql`select pix from open_finance_contas where id = ${linhaId}`))[0].pix as boolean

/** O Salvar só grava com a chave ligada para o grupo; a trava da liberação é do arquivo inteiro (`before`). */
async function comAChaveLigada(corpo: () => Promise<void>) {
  try {
    await ligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA, 'todos')
    await corpo()
  } finally {
    await desligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA)
  }
}

test('corrida: o Salvar "Sim" de G chega primeiro e o Editar grupo de H com o ID da mesma conta espera por ele, vê o "Sim" e recusa', async () => {
  const { g, h, conta, linhaG } = await semearGeH()
  comoAdmin(g)
  await comAChaveLigada(async () => {
    const segura = await sessaoQueSegura(url)
    try {
      // O Salvar de G passa pela conferência e fica esperando só no update da linha, que a outra sessão trava.
      await segura.travar('select id from open_finance_contas where id = $1 for update', [linhaG])
      const salvando = salvarDeG(g, linhaG)
      const pidDoSalvar = await novoEsperando(segura, [segura.pid])
      const editando = editar(h.grupoId, { mcpaiContasPix: conta })
      // O Editar grupo de H tem de esperar o Salvar (a tranca comum): sem ela ele passaria agora, sem ver o "Sim" que ainda não foi confirmado.
      await novoEsperando(segura, [pidDoSalvar])
      await segura.soltar()

      assert.equal(await salvando, null)
      assert.deepEqual(await editando, recusa(fraseDaTrava('pix', g.grupoNome)))
    } finally {
      await segura.fim()
    }
  })
  assert.equal(await pixDaLinha(linhaG), true)
  assert.deepEqual(await idsDoGrupo(h.grupoId), [])
})

test('corrida: o Editar grupo de H chega primeiro e o Salvar "Sim" de G na mesma conta espera por ele, vê o ID de H e recusa com o nome de H', async () => {
  const { g, h, conta, linhaG } = await semearGeH()
  comoAdmin(g)
  await comAChaveLigada(async () => {
    const segura = await sessaoQueSegura(url)
    try {
      // O Editar de H passa pela conferência e fica esperando só no update do CNPJ dele, que a outra sessão trava.
      await segura.travar('select id from cnpjs_grupo where grupo_id = $1 for update', [h.grupoId])
      const editando = editar(h.grupoId, { nome: h.nome, mcpaiContasPix: conta })
      const pidDoEditar = await novoEsperando(segura, [segura.pid])
      const salvando = salvarDeG(g, linhaG)
      // O Salvar de G tem de esperar o Editar (a tranca comum): sem ela ele gravaria o "Sim" agora, sem ver o ID que ainda não foi confirmado.
      await novoEsperando(segura, [pidDoEditar])
      await segura.soltar()

      assert.deepEqual(await editando, { ok: true, dados: { aviso: null } })
      const recusado = await salvando
      assert.ok(recusado instanceof Error)
      assert.equal(recusado.message, fraseDaTrava('pix', h.nome))
    } finally {
      await segura.fim()
    }
  })
  assert.equal(await pixDaLinha(linhaG), false)
  assert.deepEqual(await idsDoGrupo(h.grupoId), [conta])
})

test('a tranca só é pedida quando há o que conferir: Salvar sem "Sim" no PIX e Editar grupo sem ID novo passam com a tranca ocupada', async () => {
  const { g, h, conta, linhaG } = await semearGeH()
  await guardarIds(h.grupoId, [conta])
  comoAdmin(g)
  await comAChaveLigada(async () => {
    const segura = await sessaoQueSegura(url)
    let esperou: ReturnType<typeof setTimeout> | undefined
    try {
      await segura.travar('select pg_advisory_xact_lock(hashtext($1))', [CHAVE_DA_TRAVA_SIM_X_IDS])
      const semEsperar = (async () => {
        const salvou = await salvarDeG(g, linhaG, PEDE_SO_NAO)
        const soOnome = await editar(h.grupoId, { nome: 'Só o nome mudou' })
        const mesmoId = await editar(h.grupoId, { mcpaiContasPix: conta })
        return { salvou, soOnome, mesmoId }
      })()
      const passou = await Promise.race([semEsperar, new Promise<null>(r => { esperou = setTimeout(() => r(null), 5000) })])
      assert.deepEqual(passou, { salvou: null, soOnome: { ok: true, dados: { aviso: null } }, mesmoId: { ok: true, dados: { aviso: null } } })
    } finally {
      clearTimeout(esperou)
      await segura.soltar().catch(() => {})
      await segura.fim()
    }
  })
  assert.deepEqual(await idsDoGrupo(h.grupoId), [conta])
})

// ─── Corrida: o Editar grupo de H (ID novo) x a conversão de G ─────────────────────────────────────────────────────────────────
// A conversão grava "Sim" no PIX sem passar pelo Salvar: sem a mesma tranca, o Editar de H confere antes de ela confirmar, passa, e a conta fica na
// lista de H e em "Sim" em G. Aqui G é o grupo que converte (a leitura já guardou a conta dele, sem resposta) e H outro grupo da mesma Rede.

/** G (`conv`: sem conversão, com URL própria e a conta já guardada, do CNPJ dele) e H (`outro`: mesma Rede, com URL própria). */
async function semearParaConverter() {
  const conv = await semearRede('conv')
  const outro = await semearOutroGrupo(conv)
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(`https://api.mcp.ai/ficticia/${randomUUID()}`)} where id = ${outro.grupoId}`)
  const cnpjDoConv = await cnpjDoId(db, await cnpjIdDoGrupo(db, conv.grupoId))
  const conta = nova()
  await linha(conv, conta, { respondidoEm: null, titularDocumento: cnpjDoConv })
  return { conv, outro, conta, cnpjDoConv }
}
/** O mcp.ai falso com uma única conta corrente, do titular dado. `restaurar` devolve o fetch que quebra. */
const mcpaiComConta = (conta: string, titular: string) => instalarMcpaiFalso({
  contas: { BANK: [{ id: conta, item_id: 'cx-secreta', subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '987654321-0', taxNumber: titular }], CREDIT: [] },
})
const converter = (conv: Rede) => converterGrupo({ grupoId: conv.grupoId, usuarioId: conv.adminId })
const pixDaConta = async (grupoId: string, conta: string) => (await execRows(sql`select pix from open_finance_contas where grupo_id = ${grupoId} and conta_mcpai = ${conta}`))[0].pix as boolean
const conversoesDe = async (grupoId: string) => (await execRows(sql`select 1 from open_finance_conversoes where grupo_id = ${grupoId}`)).length
const CONTAGENS_DE_UMA_CONTA = { contas: 1, pix: 1, despesa: 0, sobrasPix: 0, sobrasDespesa: 0, outraRede: 0, simEmOutroGrupo: 0, divergentes: 0 }

test('corrida: a conversão de G chega primeiro e o Editar grupo de H com o ID da conta que ela põe em "Sim" espera por ela, vê o "Sim" e recusa', async () => {
  const { conv, outro, conta, cnpjDoConv } = await semearParaConverter()
  const falso = mcpaiComConta(conta, cnpjDoConv)
  comoAdmin(conv)
  try {
    await comAChaveLigada(async () => {
      const segura = await sessaoQueSegura(url)
      try {
        // A conversão confere o grupo e fica esperando só na gravação da linha da conta, que a outra sessão trava.
        await segura.travar('select id from open_finance_contas where grupo_id = $1 for update', [conv.grupoId])
        const convertendo = converter(conv)
        const pidDaConversao = await novoEsperando(segura, [segura.pid])
        const editando = editar(outro.grupoId, { mcpaiContasPix: conta })
        // O Editar grupo de H tem de esperar a conversão (a tranca comum): sem ela ele passaria agora, sem ver o "Sim" que ainda não foi confirmado.
        await novoEsperando(segura, [pidDaConversao])
        await segura.soltar()

        assert.deepEqual(await convertendo, { ok: true, situacao: 'convertido', contagens: CONTAGENS_DE_UMA_CONTA })
        assert.deepEqual(await editando, recusa(fraseDaTrava('pix', conv.grupoNome)))
      } finally {
        await segura.fim()
      }
    })
  } finally {
    falso.restaurar()
  }
  assert.equal(await pixDaConta(conv.grupoId, conta), true)
  assert.deepEqual(await idsDoGrupo(outro.grupoId), [])
})

test('corrida: o Salvar "Sim" de H na mesma conta chega primeiro e a conversão de G espera por ele, vê o "Sim" e recusa pela trava, sem gravar nada', async () => {
  const { conv, outro, conta, cnpjDoConv } = await semearParaConverter()
  await db.insert(schema.openFinanceConversoes).values({ grupoId: outro.grupoId, conferencia: {} })
  const [daOutra] = await db.insert(schema.openFinanceContas).values({ contaId: conv.contaId, grupoId: outro.grupoId, contaMcpai: conta, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: VISTA })
    .returning({ id: schema.openFinanceContas.id })
  const falso = mcpaiComConta(conta, cnpjDoConv)
  try {
    await comAChaveLigada(async () => {
      const segura = await sessaoQueSegura(url)
      try {
        // O Salvar de H passa pela conferência e fica esperando só no update da linha, que a outra sessão trava, segurando a tranca do "Sim" no PIX.
        await segura.travar('select id from open_finance_contas where id = $1 for update', [daOutra.id])
        const salvando = salvarResposta({ grupoId: outro.grupoId, linhaId: daOutra.id, pedido: PEDE_SIM_NO_PIX, usuarioId: conv.adminId }).then(() => null, (e: unknown) => e)
        const pidDoSalvar = await novoEsperando(segura, [segura.pid])
        const convertendo = converter(conv)
        // A conversão tem de esperar o Salvar ANTES de ler os "Sim" dos outros grupos: lendo antes ela não veria o "Sim" que ele vai confirmar, e o
        // índice barraria a gravação com um erro que a tela mostra como "não deu para ler".
        await novoEsperando(segura, [pidDoSalvar])
        await segura.soltar()

        assert.equal(await salvando, null)
        assert.deepEqual(await convertendo, { ok: false, situacao: 'recusada', motivos: ['sim_em_outro_grupo'], contagens: { ...CONTAGENS_DE_UMA_CONTA, simEmOutroGrupo: 1 } })
      } finally {
        await segura.fim()
      }
    })
  } finally {
    falso.restaurar()
  }
  assert.equal(await pixDaConta(outro.grupoId, conta), true)
  assert.equal(await pixDaConta(conv.grupoId, conta), false)
  assert.equal(await conversoesDe(conv.grupoId), 0)
})

test('a conversão só pede a tranca quando vai gravar "Sim" no PIX: sem nenhum, converte mesmo com a tranca ocupada', async () => {
  const { conv, conta } = await semearParaConverter()
  const falso = mcpaiComConta(conta, cnpjDeTeste())
  try {
    await comAChaveLigada(async () => {
      const segura = await sessaoQueSegura(url)
      let esperou: ReturnType<typeof setTimeout> | undefined
      try {
        await segura.travar('select pg_advisory_xact_lock(hashtext($1))', [CHAVE_DA_TRAVA_SIM_X_IDS])
        const passou = await Promise.race([converter(conv), new Promise<null>(r => { esperou = setTimeout(() => r(null), 5000) })])
        assert.deepEqual(passou, { ok: true, situacao: 'convertido', contagens: { ...CONTAGENS_DE_UMA_CONTA, pix: 0 } })
      } finally {
        clearTimeout(esperou)
        await segura.soltar().catch(() => {})
        await segura.fim()
      }
    })
  } finally {
    falso.restaurar()
  }
  assert.equal(await pixDaConta(conv.grupoId, conta), false)
})

// ─── Grupo na página do Open Finance (#634, PR10a): chave ligada e convertido ────────────────────────────────────────────────────
// A URL e os IDs do PIX são da página do Open Finance do grupo: o Editar grupo recusa o pedido que os traz (tela de antes da conversão, ou
// forjado), antes de qualquer consulta de fora, e a lista de grupos diz à tela quando escondê-los. Fora disso (não convertido, ou chave desligada) segue como sempre.

const FRASE_NA_PAGINA = 'A URL e os IDs deste grupo ficam na página do Open Finance. Recarregue a página e tente de novo.'
const urlGuardada = async (grupoId: string) => (await execRows(sql`select mcpai_endpoint_url as url from grupos where id = ${grupoId}`))[0].url as string
/** Um grupo com URL própria e dois IDs do PIX guardados. */
async function comUrlEIds(rotulo: string) {
  const h = await semearRede(rotulo)
  await guardarIds(h.grupoId, ['conta-a', 'conta-b'])
  return h
}
const PEDIDOS_DE_URL_E_IDS = [
  { mcpaiEndpointUrl: 'https://api.mcp.ai/ficticia/outra' },
  { mcpaiEndpointUrl: 'http://sem-https' },
  { mcpaiRemover: true },
  { mcpaiContasPix: 'conta-c' },
  { mcpaiContasPix: '' },
  { mcpaiEndpointUrl: 'https://api.mcp.ai/ficticia/outra', mcpaiRemover: true, mcpaiContasPix: '' },
  { mcpaiRemover: false, mcpaiEndpointUrl: '', mcpaiContasPix: 'conta-a, conta-b' },
]

test('grupo convertido com a chave: pedido com URL, remoção ou IDs (até vazio) é recusado e nada grava, nem o nome; a recusa vem antes do Mercado Pago', async () => {
  const h = await comUrlEIds('h')
  await converterGrupoNaBase(db, h)
  const urlAntes = await urlGuardada(h.grupoId)
  comoAdmin(h)

  await comAChaveLigada(async () => {
    for (const pedido of PEDIDOS_DE_URL_E_IDS) {
      assert.deepEqual(await editar(h.grupoId, { nome: 'Nome que não grava', ...pedido }), recusa(FRASE_NA_PAGINA), JSON.stringify(pedido))
    }
    // O Mercado Pago é consultado antes da transação: com a recusa primeiro, o token colado nem chega à rede (o fetch deste teste quebra).
    assert.deepEqual(await editar(h.grupoId, { mpToken: 'APP_USR-conta-de-teste-ficticia-000000000', mcpaiContasPix: 'conta-c' }), recusa(FRASE_NA_PAGINA))
  })
  assert.equal(await urlGuardada(h.grupoId), urlAntes)
  assert.deepEqual(await idsDoGrupo(h.grupoId), ['conta-a', 'conta-b'])
  assert.equal(await nomeDoGrupo(h.grupoId), h.grupoNome)
})

test('grupo convertido com a chave: o pedido do diálogo novo (sem URL, remoção nem IDs, ou com a URL em branco) grava o resto e deixa a URL e os IDs como estavam', async () => {
  const h = await comUrlEIds('h')
  await converterGrupoNaBase(db, h)
  const urlAntes = await urlGuardada(h.grupoId)
  comoAdmin(h)

  await comAChaveLigada(async () => {
    assert.deepEqual(await editar(h.grupoId, { nome: 'Só o nome mudou' }), { ok: true, dados: { aviso: null } })
    assert.deepEqual(await editar(h.grupoId, { nome: 'De novo', mcpaiEndpointUrl: '   ', mcpaiRemover: false }), { ok: true, dados: { aviso: null } })
  })
  assert.equal(await nomeDoGrupo(h.grupoId), 'De novo')
  assert.equal(await urlGuardada(h.grupoId), urlAntes)
  assert.deepEqual(await idsDoGrupo(h.grupoId), ['conta-a', 'conta-b'])
})

test('a conversão acontece durante a consulta ao Mercado Pago: o Salvar com URL e IDs recusa dentro da transação, e nada grava', async () => {
  const h = await comUrlEIds('h')
  const urlAntes = await urlGuardada(h.grupoId)
  comoAdmin(h)
  const token = `APP_USR-${randomUUID()}-${randomUUID()}`
  const mpTokenAntes = process.env.MP_ACCESS_TOKEN
  delete process.env.MP_ACCESS_TOKEN
  // A consulta ao Mercado Pago é a única espera entre a conferência de antes e a transação: é nela que outro Admin Geral converte o grupo.
  globalThis.fetch = (async () => {
    await converterGrupoNaBase(db, h)
    return { ok: true, status: 200, json: async () => ({ id: 987654321, nickname: 'LOJA FICTICIA', tags: ['normal'] }) } as Response
  }) as typeof fetch

  try {
    await comAChaveLigada(async () => {
      assert.deepEqual(await editar(h.grupoId, { nome: 'Nome que não grava', mpToken: token, mcpaiContasPix: 'conta-c' }), recusa(FRASE_NA_PAGINA))
    })
  } finally {
    globalThis.fetch = (async () => { throw new Error('o Editar grupo não fala com a rede neste teste') }) as typeof fetch
    if (mpTokenAntes !== undefined) process.env.MP_ACCESS_TOKEN = mpTokenAntes
  }
  assert.equal(await urlGuardada(h.grupoId), urlAntes)
  assert.deepEqual(await idsDoGrupo(h.grupoId), ['conta-a', 'conta-b'])
  assert.equal(await nomeDoGrupo(h.grupoId), h.grupoNome)
  assert.equal((await execRows(sql`select 1 from mercadopago_config where grupo_id = ${h.grupoId}`)).length, 0)
})

test('grupo convertido sem URL própria (a chave ligada): a mesma recusa, e a URL só entra pela página', async () => {
  const h = await comUrlEIds('h')
  await converterGrupoNaBase(db, h)
  await db.execute(sql`update grupos set mcpai_endpoint_url = null where id = ${h.grupoId}`)
  comoAdmin(h)

  await comAChaveLigada(async () => {
    assert.deepEqual(await editar(h.grupoId, { mcpaiEndpointUrl: 'https://api.mcp.ai/ficticia/nova' }), recusa(FRASE_NA_PAGINA))
  })
  assert.equal(await execRows(sql`select mcpai_endpoint_url as url from grupos where id = ${h.grupoId}`).then(r => r[0].url), null)
})

test('fora da página do Open Finance (grupo ainda não convertido, ou chave desligada): URL, remoção e IDs gravam como sempre', async () => {
  const antes = await comUrlEIds('antes')
  const desligada = await comUrlEIds('desligada')
  await converterGrupoNaBase(db, desligada)
  const nova = `https://api.mcp.ai/ficticia/${randomUUID()}`

  comoAdmin(antes)
  await comAChaveLigada(async () => {
    assert.deepEqual(await editar(antes.grupoId, { mcpaiEndpointUrl: nova, mcpaiContasPix: 'conta-z' }), { ok: true, dados: { aviso: null } })
    assert.deepEqual(await idsDoGrupo(antes.grupoId), ['conta-z'])
    assert.deepEqual(await editar(antes.grupoId, { mcpaiRemover: true }), { ok: true, dados: { aviso: null } })
    assert.equal(await execRows(sql`select mcpai_endpoint_url as url from grupos where id = ${antes.grupoId}`).then(r => r[0].url), null)
    assert.deepEqual(await idsDoGrupo(antes.grupoId), [], 'remover a chave apaga os IDs junto, como sempre')
  })

  comoAdmin(desligada)
  assert.deepEqual(await editar(desligada.grupoId, { mcpaiEndpointUrl: nova, mcpaiContasPix: 'conta-y' }), { ok: true, dados: { aviso: null } })
  assert.deepEqual(await idsDoGrupo(desligada.grupoId), ['conta-y'])
})

test('a lista de grupos marca "na página do Open Finance" só com a chave ligada E a conversão feita; um dos dois sozinho não basta', async () => {
  const [convertido, naoConvertido, semChave] = [await comUrlEIds('c'), await comUrlEIds('n'), await comUrlEIds('s')]
  await converterGrupoNaBase(db, convertido)
  await converterGrupoNaBase(db, semChave)
  comoAdmin(convertido)
  const marcas = async () => {
    const lista = await acoes.listarGruposAction()
    return [convertido, naoConvertido, semChave].map(g => lista.find(l => l.id === g.grupoId)!.openFinanceNaPagina)
  }

  assert.deepEqual(await marcas(), [false, false, false], 'chave desligada')
  await comAChaveLigada(async () => {
    assert.deepEqual(await marcas(), [true, false, true])
    // Chave "escolhidos" só para o grupo convertido: o outro convertido, sem a chave, não é marcado.
    await ligarLiberacao(db, CHAVE_OPEN_FINANCE_POR_CONTA, 'escolhidos', [convertido.grupoId])
    assert.deepEqual(await marcas(), [true, false, false])
  })
})
