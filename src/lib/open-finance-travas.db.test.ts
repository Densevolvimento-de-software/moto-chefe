// Teste de banco (#634, PRs 3b-3 e 4d): `travasDoGrupo`, o que a página do Admin Geral sabe de cada conta do grupo: qual OUTRO grupo (e Rede) já
// tem "Sim" no PIX e em Despesas, ou ainda não foi convertido e já tem a conta no PIX ou em Despesas pelo jeito de hoje (T3). Roda no Postgres
// descartável, com grupos e Redes de verdade; o Salvar de 3b-1 (`salvarResposta`) é chamado sobre os mesmos dados para provar que a página e o
// servidor recusam as mesmas perguntas.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { cifrar } from '@/lib/cripto'
import { BANCO_NAO_INFORMADO } from '@/lib/mcpai'
import { fraseDaTrava } from '@/lib/open-finance-por-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

const PREFIXO = 'OFTRV'
const CHAVE = 'open_finance_por_conta'
const CHAVE_DESPESA = 'despesas_conta_outro_cnpj'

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
  await desligarLiberacao(db, CHAVE, CHAVE_DESPESA)
})
after(async () => {
  if (contaIds.length > 0) {
    // O log e as linhas de Despesas apontam para o grupo sem cascata.
    for (const tabela of ['log_acoes', 'open_finance_contas_despesa']) {
      await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in (select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`)
    }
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

const converterGrupo = (g: Pick<Base, 'grupoId'>) => db.insert(schema.openFinanceConversoes).values({ grupoId: g.grupoId, conferencia: {} })
/** O Salvar como o servidor o recebe: a frase da recusa, ou null quando gravou. */
const salvar = (g: Pick<Rede, 'grupoId' | 'usuario'>, linhaId: string, pedido: Record<string, unknown>) =>
  salvarResposta({ grupoId: g.grupoId, linhaId, pedido, usuarioId: g.usuario }).then(() => null, (e: Error) => e.message)
const PEDE_PIX = { despesa: false, pix: true, custo: '0' }
const PEDE_DESPESA = { despesa: true, despesaDesde: '2026-12-01', pix: false }
const PEDE_NAO = { despesa: false, pix: false }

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
    const pedir = (r: Record<string, unknown>) => salvar(g, alvo, r)
    const nomeH = await nomeDoGrupo(h.grupoId)
    assert.equal(await pedir({ despesa: false, pix: true, custo: '0' }), caso.pix ? `Não salvo: esta conta já entra no PIX de ${nomeH}. Responda Não lá antes.` : null)
    assert.equal(travas?.pix?.grupo ?? null, caso.pix ? nomeH : null)
    await db.execute(sql`update open_finance_contas set pix = false, despesa = false where id = ${alvo}`)
    assert.equal(await pedir({ despesa: true, despesaDesde: '2026-12-01', pix: false }), caso.despesa ? `Não salvo: esta conta já entra em Despesas de ${nomeH}. Responda Não lá antes.` : null)
    assert.equal(travas?.despesa?.grupo ?? null, caso.despesa ? nomeH : null)
  }
})

// ─── T3 (4d): o grupo H da mesma Rede que ainda não foi convertido segue com o jeito de hoje ────────────────────────────────────

/** Outro grupo da Rede, ainda sem conversão, com o jeito de hoje: a URL própria (cifrada) e os ids do Editar grupo. */
async function semearH(g: Rede, { ids = [], url = true }: { ids?: string[]; url?: boolean } = {}) {
  const h = await semearOutroGrupo(g, 'h')
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${url ? cifrar('https://mcp.invalido.test/mcp/segredo-ficticio-h') : null}, mcpai_contas_pix_ids = ${sql.param(ids)}::text[] where id = ${h.grupoId}`)
  return h
}
const cnpjDoGrupo = async (grupoId: string) => (await execRows(sql`select cnpj from cnpjs_grupo where grupo_id = ${grupoId}`))[0].cnpj as string
const linhaDeDespesa = (grupoId: string, banco: string, contaId: string | null) =>
  db.execute(sql`insert into open_finance_contas_despesa (grupo_id, banco, conta_id, inicio_em) values (${grupoId}, ${banco}, ${contaId}, ${contaId ? '2026-09-01T03:00:00Z' : null}::timestamptz)`)
const gravado = async (id: string) => (await execRows(sql`select pix, despesa, despesa_desde::text as despesa_desde, pix_custo_taxa::text as custo, legado_pix, legado_despesa from open_finance_contas where id = ${id}`))[0]
const travasDe = async (g: Pick<Base, 'contaId' | 'grupoId'>, alvo: string) => (await travasDoGrupo(g.contaId, g.grupoId, [alvo])).get(alvo)

test('T3, PIX pelo CNPJ de H (sem URL própria): "Sim" recusado com a frase da trava e o nome de H, e a página trava o PIX; "Não" e Despesas seguem', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearH(g, { url: false })
  const alvo = await linha(g, nova(), { titularDocumento: await cnpjDoGrupo(h.grupoId) })

  assert.equal(await salvar(g, alvo, PEDE_PIX), fraseDaTrava('pix', h.nome))
  assert.equal((await gravado(alvo)).pix, false)
  assert.deepEqual(await travasDe(g, alvo), { pix: { grupo: h.nome, rede: await nomeDaRede(g.contaId) }, despesa: null })
  assert.equal(await salvar(g, alvo, PEDE_DESPESA), null, 'Despesas segue livre')
  assert.equal(await salvar(g, alvo, PEDE_NAO), null, '"Não" nunca é recusado')
})

test('T3, PIX pelo id do Editar grupo de H: a conta pelo id dela, e só com a URL própria de H', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const conta = nova()
  const comUrl = await semearH(g, { ids: [conta] })
  const alvo = await linha(g, conta)
  assert.equal(await salvar(g, alvo, PEDE_PIX), fraseDaTrava('pix', comUrl.nome))
  assert.equal((await travasDe(g, alvo))?.pix?.grupo, comUrl.nome)

  const g2 = await semearRede('g2')
  await converterGrupo(g2)
  const conta2 = nova()
  await semearH(g2, { ids: [conta2], url: false })
  const alvo2 = await linha(g2, conta2)
  assert.equal(await salvar(g2, alvo2, PEDE_PIX), null, 'o id só vale com a chave própria do grupo')
  assert.equal(await travasDe(g2, alvo2), undefined)
})

// A regra de hoje só precisa saber SE H tem URL própria, nunca o valor: o que não abre em H não pode derrubar G (o sync de H já falha sozinho).
test('T3, a URL cifrada de H que não abre não derruba a página nem o Salvar de G, e a conta pelo id de H segue travada', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const conta = nova()
  const h = await semearH(g, { ids: [conta] })
  await db.execute(sql`update grupos set mcpai_endpoint_url = 'lixo:que:nao-abre' where id = ${h.grupoId}`)
  const doId = await linha(g, conta)
  const livre = await linha(g, nova())

  assert.equal(await salvar(g, doId, PEDE_PIX), fraseDaTrava('pix', h.nome))
  assert.equal((await travasDe(g, doId))?.pix?.grupo, h.nome)
  assert.equal(await travasDe(g, livre), undefined)
  assert.equal(await salvar(g, livre, PEDE_PIX), null, 'o Salvar de uma conta que H não tem segue')
})

test('T3, a coluna da URL de H vazia não é URL própria: o id do Editar grupo de H não trava', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const conta = nova()
  const h = await semearH(g, { ids: [conta] })
  await db.execute(sql`update grupos set mcpai_endpoint_url = '' where id = ${h.grupoId}`)
  const alvo = await linha(g, conta)

  assert.equal(await travasDe(g, alvo), undefined)
  assert.equal(await salvar(g, alvo, PEDE_PIX), null)
})

test('T3, PIX pela conexão do Editar grupo de H: toda corrente dela; a linha sem conexão guardada (nula), a poupança e o cartão não casam', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const conexao = `cx-${randomUUID()}`
  const h = await semearH(g, { ids: [conexao] })
  const daConexao = await linha(g, nova(), { itemMcpai: conexao })
  const semConexao = await linha(g, nova(), { itemMcpai: null })
  const poupanca = await linha(g, nova(), { itemMcpai: conexao, tipo: 'poupanca' })
  const cartao = await linha(g, nova(), { itemMcpai: conexao, tipo: 'cartao' })

  assert.equal(await salvar(g, daConexao, PEDE_PIX), fraseDaTrava('pix', h.nome))
  assert.equal(await salvar(g, semConexao, PEDE_PIX), null, 'nulo não casa com nada')
  assert.deepEqual([...(await travasDoGrupo(g.contaId, g.grupoId, [daConexao, semConexao, poupanca, cartao])).keys()], [daConexao])
})

test('T3, Despesas pela linha de H: por conta (de outro CNPJ, com a chave ligada) trava só Despesas; com a chave desligada, ou por banco de outro CNPJ, não', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearH(g)
  const porConta = nova()
  await linhaDeDespesa(h.grupoId, 'Banco A', porConta)
  await linhaDeDespesa(h.grupoId, 'Banco A', null)
  const alvo = await linha(g, porConta)
  const doBanco = await linha(g, nova())

  await ligarLiberacao(db, CHAVE_DESPESA, 'escolhidos', [h.grupoId])
  assert.equal(await salvar(g, alvo, PEDE_DESPESA), fraseDaTrava('despesa', h.nome))
  assert.deepEqual(await travasDe(g, alvo), { pix: null, despesa: { grupo: h.nome, rede: await nomeDaRede(g.contaId) } })
  assert.equal(await salvar(g, alvo, PEDE_PIX), null, 'o PIX segue livre')
  assert.equal(await travasDe(g, doBanco), undefined, 'a linha por banco não alcança conta de outro CNPJ')

  await desligarLiberacao(db, CHAVE_DESPESA)
  assert.equal(await travasDe(g, alvo), undefined, 'chave desligada: a linha por conta é ignorada, como no sync')
})

test('T3, Despesas pela linha por banco de H: a conta do CNPJ de H naquele banco; em outro banco só o PIX (pelo CNPJ) trava', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearH(g, { url: false })
  await linhaDeDespesa(h.grupoId, 'Banco A', null)
  const cnpjDeH = await cnpjDoGrupo(h.grupoId)
  const noBanco = await linha(g, nova(), { titularDocumento: cnpjDeH, banco: 'Banco A' })
  const outroBanco = await linha(g, nova(), { titularDocumento: cnpjDeH, banco: 'Banco C' })

  assert.equal(await salvar(g, noBanco, PEDE_DESPESA), fraseDaTrava('despesa', h.nome))
  assert.equal((await travasDe(g, noBanco))?.pix?.grupo, h.nome)
  assert.equal((await travasDe(g, outroBanco))?.despesa, null)
  assert.equal((await travasDe(g, outroBanco))?.pix?.grupo, h.nome)
})

// A leitura guarda `Banco não informado` na conta que só tem marketingName; o sync de H compara a linha por banco com esse marketingName, que a linha guardada não tem.
test('T3, Despesas pela linha por banco de H: a conta guardada sem banco (só marketingName) do CNPJ de H trava com qualquer linha por banco; o banco guardado diferente da linha não', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearH(g, { url: false })
  await linhaDeDespesa(h.grupoId, 'Banco X', null)
  const cnpjDeH = await cnpjDoGrupo(h.grupoId)
  const semBanco = await linha(g, nova(), { titularDocumento: cnpjDeH, banco: BANCO_NAO_INFORMADO })
  const outroBanco = await linha(g, nova(), { titularDocumento: cnpjDeH, banco: 'Banco Y' })
  const outroCnpj = await linha(g, nova(), { titularDocumento: await cnpjDoGrupo(g.grupoId), banco: BANCO_NAO_INFORMADO })

  assert.equal(await salvar(g, semBanco, PEDE_DESPESA), fraseDaTrava('despesa', h.nome))
  assert.equal((await gravado(semBanco)).despesa, false)
  assert.equal((await travasDe(g, semBanco))?.despesa?.grupo, h.nome)
  assert.equal((await travasDe(g, outroBanco))?.despesa, null, 'o banco guardado "Banco Y" não é o da linha "Banco X"')
  assert.equal(await salvar(g, outroBanco, PEDE_DESPESA), null)
  assert.equal((await travasDe(g, outroCnpj))?.despesa ?? null, null, 'a linha por banco de H nunca alcança conta de outro CNPJ')
})

test('T3 só olha o grupo não convertido, ativo e da mesma Rede: H convertido vale só pela resposta dele; H inativo e H de outra Rede não travam', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const outraRede = await semearRede('outra')
  const conta = nova()
  const [convertido, inativo] = [await semearH(g, { ids: [conta] }), await semearH(g, { ids: [conta] })]
  await semearH(outraRede, { ids: [conta] })
  await converterGrupo(convertido)
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const alvo = await linha(g, conta)

  assert.equal(await travasDe(g, alvo), undefined, 'H convertido com "Não" (sem resposta de Sim), H inativo e H de outra Rede: sem trava')
  assert.equal(await salvar(g, alvo, PEDE_PIX), null)

  // H convertido que responde "Sim" trava pela resposta dele (a busca do "Sim" de outro grupo, como no 3b-3).
  await db.execute(sql`update open_finance_contas set pix = false where id = ${alvo}`)
  await linha(convertido, conta, respondida({ pix: true }))
  assert.equal(await salvar(g, alvo, PEDE_PIX), fraseDaTrava('pix', convertido.nome))
})

test('o "Sim" gravado por um grupo convertido vem antes do jeito de hoje de outro não convertido: a frase nomeia o do "Sim"', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const conta = nova()
  await semearH(g, { ids: [conta] })
  const convertido = await semearOutroGrupo(g, 'c')
  await converterGrupo(convertido)
  await linha(convertido, conta, respondida({ pix: true }))
  const alvo = await linha(g, conta)

  assert.equal((await travasDe(g, alvo))?.pix?.grupo, convertido.nome)
  assert.equal(await salvar(g, alvo, PEDE_PIX), fraseDaTrava('pix', convertido.nome))
})

test('cenário 23: a conta de reserva convertida (PIX "Sim" do CNPJ do grupo) responde "Não", e o custo guardado fica como está', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  await semearH(g)
  const reserva = await linha(g, nova(), respondida({ pix: true, pixCustoTaxa: '0.002500' }))
  assert.equal(await salvar(g, reserva, PEDE_NAO), null)
  assert.deepEqual([(await gravado(reserva)).pix, (await gravado(reserva)).custo], [false, '0.002500'])
})

// A mesma informação decide a página e o servidor: a pergunta aparece travada exatamente quando o Salvar recusaria o "Sim" nela.
test('a página trava a pergunta exatamente quando o Salvar recusa o "Sim" nela, nos casos do grupo não convertido', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const casos: { rotulo: string; semear: (h: Awaited<ReturnType<typeof semearH>>, conta: string) => Promise<Semente>; pix: boolean; despesa: boolean; ids?: (conta: string, conexao: string) => string[] }[] = [
    { rotulo: 'CNPJ de H', semear: async h => ({ titularDocumento: await cnpjDoGrupo(h.grupoId) }), pix: true, despesa: false },
    { rotulo: 'id da conta no Editar grupo', ids: conta => [conta], semear: async () => ({}), pix: true, despesa: false },
    { rotulo: 'id da conexão no Editar grupo', ids: (_, conexao) => [conexao], semear: async () => ({}), pix: true, despesa: false },
    { rotulo: 'linha de Despesas por conta', semear: async (h, conta) => { await linhaDeDespesa(h.grupoId, 'Banco A', conta); return {} }, pix: false, despesa: true },
    { rotulo: 'CNPJ de H e linha de Despesas por banco', semear: async h => { await linhaDeDespesa(h.grupoId, 'Banco A', null); return { titularDocumento: await cnpjDoGrupo(h.grupoId) } }, pix: true, despesa: true },
    { rotulo: 'CNPJ de H, banco guardado sem nome e linha de Despesas por banco', semear: async h => { await linhaDeDespesa(h.grupoId, 'Banco X', null); return { titularDocumento: await cnpjDoGrupo(h.grupoId), banco: BANCO_NAO_INFORMADO } }, pix: true, despesa: true },
    { rotulo: 'CNPJ de H, banco guardado diferente da linha de Despesas por banco', semear: async h => { await linhaDeDespesa(h.grupoId, 'Banco X', null); return { titularDocumento: await cnpjDoGrupo(h.grupoId), banco: 'Banco Y' } }, pix: true, despesa: false },
    { rotulo: 'nenhum jeito de hoje', semear: async () => ({}), pix: false, despesa: false },
  ]
  await ligarLiberacao(db, CHAVE_DESPESA, 'todos')
  for (const caso of casos) {
    const [conta, conexao] = [nova(), `cx-${randomUUID()}`]
    const h = await semearH(g, { ids: caso.ids?.(conta, conexao) })
    const alvo = await linha(g, conta, { itemMcpai: conexao, ...(await caso.semear(h, conta)) })
    const travas = await travasDe(g, alvo)

    assert.equal(await salvar(g, alvo, PEDE_PIX), caso.pix ? fraseDaTrava('pix', h.nome) : null, `${caso.rotulo}: PIX`)
    assert.equal(travas?.pix?.grupo ?? null, caso.pix ? h.nome : null, `${caso.rotulo}: PIX na página`)
    await db.execute(sql`update open_finance_contas set pix = false, despesa = false where id = ${alvo}`)
    assert.equal(await salvar(g, alvo, PEDE_DESPESA), caso.despesa ? fraseDaTrava('despesa', h.nome) : null, `${caso.rotulo}: Despesas`)
    assert.equal(travas?.despesa?.grupo ?? null, caso.despesa ? h.nome : null, `${caso.rotulo}: Despesas na página`)
    await db.execute(sql`delete from open_finance_contas_despesa where grupo_id = ${h.grupoId}`)
    await db.execute(sql`update grupos set ativo = false where id = ${h.grupoId}`)
  }
})

// ─── N2 (3b-3): salvar a outra pergunta não apaga o "Sim" da pergunta travada ────────────────────────────────────────────────

test('N2, PIX: a linha legado (a conta já estava nos dois grupos) mantém o "Sim", o custo e o legado quando só Despesas é salva', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearOutroGrupo(g, 'h')
  const conta = nova()
  await linha(h, conta, respondida({ pix: true }))
  const alvo = await linha(g, conta, respondida({ pix: true, legadoPix: true, pixCustoTaxa: '0.002500' }))

  assert.equal(await travasDe(g, alvo).then(t => t?.pix?.grupo), h.nome, 'a página trava o PIX e a tela manda "Não" nele')
  assert.equal(await salvar(g, alvo, PEDE_DESPESA), null)
  assert.deepEqual(await gravado(alvo), { pix: true, despesa: true, despesa_desde: '2026-12-01', custo: '0.002500', legado_pix: true, legado_despesa: false })
  assert.equal(await salvar(g, alvo, PEDE_PIX), fraseDaTrava('pix', h.nome), 'pedir "Sim" na pergunta travada segue recusado')
})

test('N2, Despesas: a linha legado mantém o "Sim" e a data quando só o PIX é salvo', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearOutroGrupo(g, 'h')
  const conta = nova()
  await linha(h, conta, respondida({ despesa: true }))
  const alvo = await linha(g, conta, respondida({ despesa: true, despesaDesde: '2026-11-01', legadoDespesa: true }))

  assert.equal(await salvar(g, alvo, { despesa: false, pix: true, custo: '0,2' }), null)
  assert.deepEqual(await gravado(alvo), { pix: true, despesa: true, despesa_desde: '2026-11-01', custo: '0.002000', legado_pix: false, legado_despesa: true })
})

test('N2, T3: o "Sim" que a conversão gravou numa conta que H (não convertido) ainda tem pelo jeito de hoje também fica, ao salvar a outra pergunta', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const h = await semearH(g, { url: false })
  const alvo = await linha(g, nova(), respondida({ pix: true, pixCustoTaxa: '0.001000', titularDocumento: await cnpjDoGrupo(h.grupoId) }))

  assert.equal(await travasDe(g, alvo).then(t => t?.pix?.grupo), h.nome)
  assert.equal(await salvar(g, alvo, PEDE_DESPESA), null)
  assert.deepEqual([(await gravado(alvo)).pix, (await gravado(alvo)).custo, (await gravado(alvo)).despesa], [true, '0.001000', true])
})

test('N2: a pergunta que NÃO está travada segue o pedido, e o "Não" apaga o "Sim" e a data guardados', async () => {
  const g = await semearRede('g')
  await converterGrupo(g)
  const alvo = await linha(g, nova(), respondida({ pix: true, despesa: true, despesaDesde: '2026-11-01' }))
  assert.equal(await salvar(g, alvo, PEDE_NAO), null)
  assert.deepEqual(await gravado(alvo), { pix: false, despesa: false, despesa_desde: null, custo: '0.000000', legado_pix: false, legado_despesa: false })
})
