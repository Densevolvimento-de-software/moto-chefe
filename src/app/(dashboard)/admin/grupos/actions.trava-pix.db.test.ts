// Teste de banco (#634, PR5b): o Editar grupo não deixa liberar no PIX, pelos IDs, uma conta (ou a conexão dela) que OUTRO grupo já tem em "Sim".
// Fronteira simulada: quem está logado, next/cache e a rede (nenhuma chamada sai: o fetch daqui quebra). Grupo, Rede, respostas por conta,
// cifra da URL e a transação rodam no Postgres descartável; o pedido vai pela Server Action, como o navegador o mandaria.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { cifrar } from '@/lib/cripto'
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
const fetchOriginal = globalThis.fetch
before(async () => {
  globalThis.fetch = (async () => { throw new Error('o Editar grupo não fala com a rede neste teste') }) as typeof fetch
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  acoes = await import('./actions')
})
beforeEach(() => { sessao = {} })

const contaIds: string[] = []
after(async () => {
  globalThis.fetch = fetchOriginal
  for (const m of mocks) m.restore()
  if (contaIds.length > 0) await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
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
