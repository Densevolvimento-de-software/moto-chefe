// Teste de banco (#634, PR 3b-3): `travasDoGrupo`, o que a página do Admin Geral sabe de cada conta do grupo: qual OUTRO grupo (e Rede) já
// tem "Sim" no PIX e em Despesas. Roda no Postgres descartável, com grupos e Redes de verdade; o Salvar de 3b-1 (`salvarResposta`) é chamado
// sobre os mesmos dados para provar que a página e o servidor recusam as mesmas perguntas.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const PREFIXO = 'OFTRV'
const CHAVE = 'open_finance_por_conta'

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let travasDoGrupo: typeof import('@/lib/open-finance-respostas')['travasDoGrupo']
let salvarResposta: typeof import('@/lib/open-finance-respostas')['salvarResposta']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ travasDoGrupo, salvarResposta } = await import('@/lib/open-finance-respostas'))
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let silenciados: ReturnType<typeof mock.method>[] = []
beforeEach(async () => {
  silenciados = [mock.method(console, 'log', () => {}), mock.method(console, 'error', () => {})]
  await ligarLiberacao(db, CHAVE, 'todos')
})
afterEach(async () => {
  for (const m of silenciados) m.mock.restore()
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  if (contaIds.length > 0) {
    // O log aponta para o grupo sem cascata.
    await db.execute(sql`delete from log_acoes where grupo_id in (select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Rede = Base & { usuario: string }
/** Uma Rede (Conta) nova, com um grupo de uma loja e um Admin Geral. O grupo e a Rede nascem com nomes diferentes só para o teste provar de quem é cada nome. */
async function semearRede(rotulo: string): Promise<Rede> {
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() })
  contaIds.push(base.contaId)
  await db.execute(sql`update grupos set nome = ${`Grupo ${base.nome}`} where id = ${base.grupoId}`)
  return { ...base, usuario: await semearUsuario(db, base, { papel: 'admin_geral', comConta: true }) }
}
/** Outro grupo na mesma Rede. */
async function semearOutroGrupo(rede: Rede, rotulo: string) {
  const [g] = await db.insert(schema.grupos).values({ contaId: rede.contaId, nome: `Grupo ${rotulo} ${randomUUID().slice(0, 8)}`, cnpj: cnpjDeTeste() }).returning({ id: schema.grupos.id, nome: schema.grupos.nome })
  return { ...rede, grupoId: g.id, nome: g.nome }
}
const nomeDoGrupo = async (grupoId: string) => (await execRows(sql`select nome from grupos where id = ${grupoId}`))[0].nome as string
const nomeDaRede = async (contaId: string) => (await execRows(sql`select nome from contas where id = ${contaId}`))[0].nome as string

type Semente = Partial<typeof schema.openFinanceContas.$inferInsert>
const VISTA = new Date('2026-12-01T12:00:00Z')
async function linha(g: Pick<Base, 'grupoId' | 'contaId'>, contaMcpai: string, o: Semente = {}): Promise<string> {
  const [l] = await db.insert(schema.openFinanceContas).values({
    contaId: g.contaId, grupoId: g.grupoId, contaMcpai, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: VISTA, ...o,
  }).returning({ id: schema.openFinanceContas.id })
  return l.id
}
const respondida = (o: Semente = {}): Semente => ({ respondidoEm: new Date('2026-12-02T12:00:00Z'), ...o })
const nova = () => `conta-${randomUUID()}`

test('PIX com "Sim" em outro grupo de outra Rede: devolve o grupo e a Rede, só no PIX; Despesas segue livre', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  const conta = nova()
  await linha(h, conta, respondida({ pix: true }))
  const alvo = await linha(g, conta)

  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, [alvo]))], [[alvo, {
    pix: { grupo: await nomeDoGrupo(h.grupoId), rede: await nomeDaRede(h.contaId) }, despesa: null,
  }]])
})

test('Despesas com "Sim" em outro grupo da mesma Rede: devolve o grupo e a Rede, só em Despesas; o PIX segue livre', async () => {
  const g = await semearRede('g')
  const g2 = await semearOutroGrupo(g, 'g2')
  const conta = nova()
  await linha(g2, conta, respondida({ despesa: true }))
  const alvo = await linha(g, conta)

  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, [alvo]))], [[alvo, {
    pix: null, despesa: { grupo: await nomeDoGrupo(g2.grupoId), rede: await nomeDaRede(g.contaId) },
  }]])
})

test('cada pergunta traz o seu grupo: PIX num e Despesas em outro', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  const g2 = await semearOutroGrupo(g, 'g2')
  const conta = nova()
  await linha(h, conta, respondida({ pix: true }))
  await linha(g2, conta, respondida({ despesa: true }))
  const alvo = await linha(g, conta)

  const [travas] = (await travasDoGrupo(g.contaId, g.grupoId, [alvo])).values()
  assert.equal(travas.pix?.grupo, await nomeDoGrupo(h.grupoId))
  assert.equal(travas.despesa?.grupo, await nomeDoGrupo(g2.grupoId))
})

test('não é trava: "Não" no outro grupo, "Sim" legado (a conta que já está em dois grupos), o "Sim" do próprio grupo e conta que só este grupo tem', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  const [comNao, comLegado, minha, sozinha] = [nova(), nova(), nova(), nova()]
  await linha(h, comNao, respondida())
  await linha(h, comLegado, respondida({ pix: true, legadoPix: true, despesa: true, legadoDespesa: true }))
  const ids = [
    await linha(g, comNao),
    await linha(g, comLegado, respondida({ pix: true, legadoPix: true })),
    await linha(g, minha, respondida({ pix: true, despesa: true })),
    await linha(g, sozinha),
  ]
  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, ids))], [])
})

test('o "Sim" legado de uma pergunta não esconde o "Sim" de verdade da outra', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  const conta = nova()
  await linha(h, conta, respondida({ pix: true, legadoPix: true, despesa: true }))
  const alvo = await linha(g, conta)

  const [travas] = (await travasDoGrupo(g.contaId, g.grupoId, [alvo])).values()
  assert.equal(travas.pix, null)
  assert.equal(travas.despesa?.grupo, await nomeDoGrupo(h.grupoId))
})

test('só as linhas pedidas, só deste grupo e desta Rede: id de linha de outro grupo, de outra Rede ou inexistente não entra', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  const g2 = await semearOutroGrupo(g, 'g2')
  const conta = nova()
  await linha(h, conta, respondida({ pix: true }))
  const minha = await linha(g, conta)
  const doOutroGrupo = await linha(g2, conta)
  const deOutraRede = await linha(h, nova())
  const outraSemTrava = await linha(g, nova())

  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, [doOutroGrupo, deOutraRede, randomUUID(), outraSemTrava])).keys()], [], 'só as do grupo da página')
  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, [minha, outraSemTrava])).keys()], [minha], 'só a linha com trava aparece')
  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, [])).keys()], [])
  assert.deepEqual([...(await travasDoGrupo(h.contaId, g.grupoId, [minha])).keys()], [], 'a Rede do pedido tem de ser a do grupo')
})

// O que sai daqui vai à página do Admin Geral: nome do outro grupo e da Rede, e nada mais dele.
test('só o nome do outro grupo e o da Rede: nem a conta do mcp.ai, nem banco, final, titular, loja ou CNPJ do outro grupo', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  const conta = nova()
  const titular = cnpjDeTeste()
  await linha(h, conta, respondida({ pix: true, banco: 'Banco Do Outro Grupo', final: '9876', titularDocumento: titular }))
  const alvo = await linha(g, conta)

  const saida = JSON.stringify([...(await travasDoGrupo(g.contaId, g.grupoId, [alvo]))])
  assert.ok(saida.includes(await nomeDoGrupo(h.grupoId)), 'o nome do outro grupo sai')
  for (const proibido of [conta, 'Banco Do Outro Grupo', '9876', titular, 'Loja', (await execRows(sql`select cnpj from grupos where id = ${h.grupoId}`))[0].cnpj as string]) {
    assert.equal(saida.includes(proibido), false, proibido)
  }
})

// A página e o servidor decidem pela mesma informação: a pergunta aparece travada exatamente quando o Salvar recusaria o "Sim" nela.
test('a página trava a pergunta exatamente quando o Salvar recusa o "Sim" nela, com o mesmo grupo', async () => {
  const g = await semearRede('g')
  const h = await semearRede('h')
  await db.insert(schema.openFinanceConversoes).values({ grupoId: g.grupoId, conferencia: {} })
  const casos = [
    { pix: h, despesa: undefined }, { pix: undefined, despesa: h }, { pix: h, despesa: h }, { pix: undefined, despesa: undefined },
  ]
  for (const caso of casos) {
    const conta = nova()
    if (caso.pix || caso.despesa) await linha(h, conta, respondida({ pix: !!caso.pix, despesa: !!caso.despesa }))
    const alvo = await linha(g, conta)
    const travas = (await travasDoGrupo(g.contaId, g.grupoId, [alvo])).get(alvo)
    const pedir = (r: Record<string, unknown>) => salvarResposta({ grupoId: g.grupoId, linhaId: alvo, pedido: r, usuarioId: g.usuario }).then(() => null, (e: Error) => e.message)
    const nomeH = await nomeDoGrupo(h.grupoId)
    assert.equal(await pedir({ despesa: false, pix: true, custo: '0' }), caso.pix ? `Não salvo: esta conta já entra no PIX de ${nomeH}. Responda Não lá antes.` : null)
    assert.equal(travas?.pix?.grupo ?? null, caso.pix ? nomeH : null)
    await db.execute(sql`update open_finance_contas set pix = false, despesa = false where id = ${alvo}`)
    assert.equal(await pedir({ despesa: true, despesaDesde: '2026-12-01', pix: false }), caso.despesa ? `Não salvo: esta conta já entra em Despesas de ${nomeH}. Responda Não lá antes.` : null)
    assert.equal(travas?.despesa?.grupo ?? null, caso.despesa ? nomeH : null)
  }
})
