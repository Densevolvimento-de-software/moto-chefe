// Teste de banco: o Salvar da resposta de uma conta do Open Finance do grupo (#634, PR3b-1), chamado como o navegador faria, com o
// pedido forjado quando o caso pede. Fronteira simulada: quem está logado (cliente do Supabase), cookie e next/cache, e o mcp.ai
// (fetch falso) só nos casos que leem ou sincronizam. Papel, Liberação, conversão, travas e gravação rodam no Postgres descartável.
import { after, afterEach, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, semearContaBase, semearGrupo, semearUsuario, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { instalarMcpaiFalso, type CenarioMcpai } from '@/test/mcpai-falso'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'
import { cifrar as cifrarSegredo } from '@/lib/cripto'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

const PREFIXO = 'OFRSP'
const CHAVE = 'open_finance_por_conta'
const OK = { ok: true, dados: undefined }
const NAO_ENCONTRADA = { ok: false, erro: 'Conta não encontrada.' }
const DESLIGADA = { ok: false, erro: 'Esta função não está disponível' }

let logadoComo: string | null = null
let cookieGrupo: string | undefined
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({ data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })
mock.module('next/headers', { namedExports: {
  cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
  headers: async () => new Headers(),
} })

type Schema = typeof import('@/lib/db/schema')
let db: typeof import('@/lib/db')['db']
let execRows: typeof import('@/lib/db')['execRows']
let schema: Schema
let acoes: typeof import('./actions')
let sincronizarPix: typeof import('@/lib/pix-sync')['sincronizarPix']
let lerContasDoGrupo: typeof import('@/lib/open-finance-contas')['lerContasDoGrupo']
let soltarTrava: () => Promise<void>

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  acoes = await import('./actions')
  ;({ sincronizarPix } = await import('@/lib/pix-sync'))
  ;({ lerContasDoGrupo } = await import('@/lib/open-finance-contas'))
  soltarTrava = await travarChaveDeTeste()
})

const contaIds: string[] = []
let falso: ReturnType<typeof instalarMcpaiFalso> | undefined
let silenciados: ReturnType<typeof mock.method>[] = []
beforeEach(async () => {
  logadoComo = null
  cookieGrupo = undefined
  silenciados = [mock.method(console, 'log', () => {}), mock.method(console, 'error', () => {}), mock.method(console, 'warn', () => {})]
  await ligarLiberacao(db, CHAVE, 'todos')
})
afterEach(async () => {
  falso?.restaurar()
  falso = undefined
  for (const m of silenciados) m.mock.restore()
  await desligarLiberacao(db, CHAVE)
})
after(async () => {
  if (contaIds.length > 0) {
    const gruposDaConta = sql`(select id from grupos where conta_id = any(${sql.param(contaIds)}::uuid[]))`
    // O log e o PIX guardado apontam para o grupo sem cascata.
    for (const tabela of ['log_acoes', 'pix_recebimentos_mcp', 'pix_mcp_sync_status']) {
      await db.execute(sql`delete from ${sql.identifier(tabela)} where grupo_id in ${gruposDaConta}`)
    }
    await apagarContasSemeadas(db, { contaIds, prefixo: PREFIXO })
  }
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

type Rede = Base & { cnpj: string; usuarios: Record<string, string> }

/** Uma Rede (Conta) nova, com um grupo de uma loja e um usuário de cada papel pedido. A chave do grupo (URL do mcp.ai) é opcional. */
async function semearRede(rotulo: string, papeis: string[] = ['admin_geral']): Promise<Rede> {
  const cnpj = cnpjDeTeste()
  const base = await semearContaBase(db, { prefixo: PREFIXO, nome: `${rotulo} ${randomUUID()}`, cnpj })
  contaIds.push(base.contaId)
  const usuarios: Record<string, string> = {}
  for (const papel of papeis) usuarios[papel] = await semearUsuario(db, base, { papel, rotulo: papel, comConta: true })
  return { ...base, cnpj, usuarios }
}

/** O marcador de conversão do grupo (P1): sem ele o Salvar recusa. */
const converter = (grupoId: string) => db.insert(schema.openFinanceConversoes).values({ grupoId, conferencia: {} })

type Semente = Partial<typeof schema.openFinanceContas.$inferInsert>
const VISTA = new Date('2026-12-01T12:00:00Z')
/** Uma linha de `open_finance_contas`; por padrão, conta corrente presente e ainda sem resposta. */
async function semearLinha(r: Pick<Base, 'grupoId' | 'contaId'>, o: Semente = {}): Promise<string> {
  const [l] = await db.insert(schema.openFinanceContas).values({
    contaId: r.contaId, grupoId: r.grupoId, contaMcpai: `conta-${randomUUID()}`, banco: 'Banco A', tipo: 'corrente', final: '1234', vistaEm: VISTA, ...o,
  }).returning({ id: schema.openFinanceContas.id })
  return l.id
}
/** Linha já respondida (a resposta exige `respondido_em`). */
const respondida = (o: Semente = {}): Semente => ({ respondidoEm: new Date('2026-12-02T12:00:00Z'), ...o })

const lerLinha = async (id: string) => (await db.select().from(schema.openFinanceContas).where(eq(schema.openFinanceContas.id, id)))[0]
const logsDe = (grupoId: string) => execRows(sql`select detalhe, usuario_id, tipo from log_acoes where grupo_id = ${grupoId} and tipo = 'opcao_grupo_alterada' order by criado_em`)
const nomeDoGrupo = async (grupoId: string) => (await execRows(sql`select nome from grupos where id = ${grupoId}`))[0].nome as string

/** Como o navegador: `usuarioId` é quem está logado; o pedido é o que a tela manda. */
function salvar(usuarioId: string | null, grupoId: string, linhaId: string, pedido: unknown) {
  logadoComo = usuarioId
  return acoes.salvarRespostaAction(grupoId, linhaId, pedido)
}
const resposta = (o: Record<string, unknown> = {}) => ({ despesa: false, despesaDesde: '', pix: false, custo: '', ...o })

test('E1: conta nova recebe Despesa "Sim" desde 01/12/2026 e PIX "Sim" com custo 0,80: grava as respostas e quem respondeu, e só elas', async () => {
  const g = await semearRede('g')
  await converter(g.grupoId)
  const alvo = await semearLinha(g, { titularDocumento: cnpjDeTeste() })
  const vizinha = await semearLinha(g)
  const antes = await lerLinha(alvo)
  const vizinhaAntes = await lerLinha(vizinha)

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde: '2026-12-01', pix: true, custo: '0,80' })), OK)

  const depois = await lerLinha(alvo)
  assert.deepEqual(
    { despesa: depois.despesa, despesaDesde: depois.despesaDesde, pix: depois.pix, custo: depois.pixCustoTaxa, por: depois.respondidoPor },
    { despesa: true, despesaDesde: '2026-12-01', pix: true, custo: '0.008000', por: g.usuarios.admin_geral },
  )
  assert.ok(depois.respondidoEm && Math.abs(Date.now() - depois.respondidoEm.getTime()) < 60_000)
  // Tudo o que a leitura guarda (e as marcas do legado) fica como estava; a linha ao lado nem é tocada.
  const { despesa: _a, despesaDesde: _b, pix: _c, pixCustoTaxa: _d, respondidoEm: _e, respondidoPor: _f, ...restoDepois } = depois
  const { despesa: _g, despesaDesde: _h, pix: _i, pixCustoTaxa: _j, respondidoEm: _k, respondidoPor: _l, ...restoAntes } = antes
  assert.deepEqual(restoDepois, restoAntes)
  assert.deepEqual(await lerLinha(vizinha), vizinhaAntes)
})

test('reserva: conta do CNPJ do grupo recebe PIX "Não" e Despesa "Não"; o sync de PIX deixa de trazer os PIX novos dela (PR5a)', async () => {
  const g = await semearRede('reserva')
  await converter(g.grupoId)
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrarSegredo('https://mcp.invalido.test/mcp/segredo-ficticio-reserva')} where id = ${g.grupoId}`)
  const contaDoBanco = `conta-${randomUUID()}`
  const alvo = await semearLinha(g, { contaMcpai: contaDoBanco, titularDocumento: g.cnpj })

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta()), OK)
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.pix, depois.despesa, depois.respondidoEm !== null], [false, false, true])

  const transacao = `tx-${randomUUID()}`
  falso = instalarMcpaiFalso({
    contas: { BANK: [{ id: contaDoBanco, item_id: 'i-reserva', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', number: '1', name: contaDoBanco, taxNumber: g.cnpj }] },
    extratos: { [contaDoBanco]: [{ id: transacao, date: new Date(Date.now() - 3_600_000).toISOString(), amount: '10.00', type: 'CREDIT', operationType: 'PIX', description: 'PIX ficticio' }] },
  })
  const sync = await sincronizarPix({ id: g.grupoId, contaId: g.contaId })
  assert.equal(sync.ok, true, sync.ok ? '' : sync.erro)
  const gravados = await execRows(sql`select transacao_id from pix_recebimentos_mcp where grupo_id = ${g.grupoId}`)
  assert.deepEqual(gravados, [])
  assert.deepEqual(falso.chamadas.filter(c => c.ferramenta === 'openfinance_list_transactions'), [], 'a conta com "Não" não tem o extrato pedido')
})

test('E5: custo "10" grava 10%, vazio grava 0 e "0,20" grava 0,2%; "10,01", "20", "abc" e custo em número são recusados sem gravar nada', async () => {
  const g = await semearRede('custo')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  const aceitos: [unknown, string][] = [['10', '0.100000'], ['', '0.000000'], ['0,20', '0.002000']]
  for (const [custo, guardado] of aceitos) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true, custo })), OK, String(custo))
    assert.equal((await lerLinha(alvo)).pixCustoTaxa, guardado, String(custo))
  }
  const antes = await lerLinha(alvo)
  for (const custo of ['10,01', '20', 'abc', 0.5, 5]) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true, custo })), { ok: false, erro: 'O custo do PIX vai de 0% a 10%.' }, String(custo))
  }
  assert.deepEqual(await lerLinha(alvo), antes)
})

test('PIX "Não" com custo no pedido: o custo guardado não muda e o do pedido, mesmo recusável, é ignorado', async () => {
  const g = await semearRede('p4')
  await converter(g.grupoId)
  const alvo = await semearLinha(g, respondida({ pix: true, pixCustoTaxa: '0.005' }))
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: false, custo: '20' })), OK)
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.pix, depois.pixCustoTaxa], [false, '0.005000'])
})

test('Despesa "Sim" sem data, com data que não existe ou fora do formato é recusada e nada grava', async () => {
  const g = await semearRede('desde')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  const antes = await lerLinha(alvo)
  for (const despesaDesde of ['', '2026-02-30', '01/12/2026', 'ontem']) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde })),
      { ok: false, erro: 'Informe desde quando esta conta entra em Despesas.' }, despesaDesde)
  }
  assert.deepEqual(await lerLinha(alvo), antes)
})

test('linha "Sim" sem data (como a conversão grava) salva sem data; "Não" apaga a data; ligar de novo sem data é recusado', async () => {
  const g = await semearRede('semdata')
  await converter(g.grupoId)
  const alvo = await semearLinha(g, respondida({ despesa: true, despesaDesde: null }))
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true })), OK)
  assert.deepEqual([(await lerLinha(alvo)).despesa, (await lerLinha(alvo)).despesaDesde], [true, null])

  const comData = await semearLinha(g, respondida({ despesa: true, despesaDesde: '2026-01-01' }))
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, comData, resposta({ despesa: true })),
    { ok: false, erro: 'Informe desde quando esta conta entra em Despesas.' })
  assert.deepEqual([(await lerLinha(comData)).despesaDesde], ['2026-01-01'])
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, comData, resposta({ despesa: false })), OK)
  assert.deepEqual([(await lerLinha(comData)).despesa, (await lerLinha(comData)).despesaDesde], [false, null])
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, comData, resposta({ despesa: true })),
    { ok: false, erro: 'Informe desde quando esta conta entra em Despesas.' })
})

test('E6: duas linhas, duas chamadas, a 2ª com custo 20: a 1ª fica gravada, a 2ª é recusada e nenhuma outra linha muda', async () => {
  const g = await semearRede('e6')
  await converter(g.grupoId)
  const [a, b, c] = [await semearLinha(g), await semearLinha(g), await semearLinha(g)]
  const [bAntes, cAntes] = [await lerLinha(b), await lerLinha(c)]
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, a, resposta({ pix: true, custo: '1' })), OK)
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, b, resposta({ pix: true, custo: '20' })), { ok: false, erro: 'O custo do PIX vai de 0% a 10%.' })
  assert.equal((await lerLinha(a)).pix, true)
  assert.deepEqual(await lerLinha(b), bAntes)
  assert.deepEqual(await lerLinha(c), cAntes)
})

const FRASE_SO_NAO = 'Esta conta não veio na última leitura. Por enquanto, só dá para responder Não.'

test('B1: conta marcada como sumida recusa "Sim" forjado, em Despesas ou no PIX, com a frase do "só Não", e nada grava', async () => {
  const g = await semearRede('sumida')
  await converter(g.grupoId)
  const alvo = await semearLinha(g, respondida({ pix: true, despesa: true, despesaDesde: '2026-10-01', ausenteDesde: new Date('2026-12-05T12:00:00Z') }))
  const antes = await lerLinha(alvo)
  for (const pedido of [resposta({ pix: true, custo: '0,8' }), resposta({ despesa: true, despesaDesde: '2026-10-01' }), resposta({ despesa: true, despesaDesde: '2026-10-01', pix: true, custo: '0,8' })]) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, pedido), { ok: false, erro: FRASE_SO_NAO }, JSON.stringify(pedido))
  }
  assert.deepEqual(await lerLinha(alvo), antes)
  assert.equal((await logsDe(g.grupoId)).length, 0)
})

test('B2: conta marcada como sumida aceita "Não" nas duas perguntas: grava, segue marcada como sumida e guarda quem respondeu', async () => {
  const g = await semearRede('sumida-nao')
  await converter(g.grupoId)
  const ausente = new Date('2026-12-05T12:00:00Z')
  const alvo = await semearLinha(g, respondida({ pix: true, pixCustoTaxa: '0.008', despesa: true, despesaDesde: '2026-10-01', ausenteDesde: ausente }))
  const outra = await semearLinha(g, respondida({ pix: true }))
  const outraAntes = await lerLinha(outra)
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta()), OK)
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.pix, depois.despesa, depois.despesaDesde, depois.pixCustoTaxa, depois.respondidoPor], [false, false, null, '0.008000', g.usuarios.admin_geral])
  assert.equal(depois.ausenteDesde?.getTime(), ausente.getTime(), 'a conta segue marcada como sumida')
  assert.deepEqual(await lerLinha(outra), outraAntes)
  assert.equal((await logsDe(g.grupoId)).length, 1)
})

// C3: a conta que não veio e nunca foi respondida decide como a que tinha "Sim" (`soAceitaNao`): "Sim" forjado recusa com a frase e o "Não" nas duas grava a resposta, que a tela agora oferece.
test('B1/B2: conta marcada como sumida e nunca respondida recusa "Sim" forjado; "Não" nas duas grava a resposta e a conta segue sumida', async () => {
  const g = await semearRede('sumida-nunca-respondida')
  await converter(g.grupoId)
  const ausente = new Date('2026-12-05T12:00:00Z')
  const alvo = await semearLinha(g, { ausenteDesde: ausente })
  const antes = await lerLinha(alvo)
  assert.equal(antes.respondidoEm, null)
  for (const pedido of [resposta({ pix: true, custo: '0,8' }), resposta({ despesa: true, despesaDesde: '2026-10-01' })]) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, pedido), { ok: false, erro: FRASE_SO_NAO }, JSON.stringify(pedido))
  }
  assert.deepEqual(await lerLinha(alvo), antes)
  assert.equal((await logsDe(g.grupoId)).length, 0)

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta()), OK)
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.pix, depois.despesa, depois.respondidoPor], [false, false, g.usuarios.admin_geral])
  assert.notEqual(depois.respondidoEm, null, 'a resposta fica gravada (respondido_em)')
  assert.equal(depois.ausenteDesde?.getTime(), ausente.getTime(), 'a conta segue marcada como sumida')
  assert.equal((await logsDe(g.grupoId)).length, 1)
})

test('PIX "Sim" forjado em poupança e em cartão é recusado e nada grava', async () => {
  const g = await semearRede('tipos')
  await converter(g.grupoId)
  for (const tipo of ['poupanca', 'cartao']) {
    const alvo = await semearLinha(g, { tipo })
    const antes = await lerLinha(alvo)
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true, despesa: true, despesaDesde: '2026-12-01' })),
      { ok: false, erro: 'O pedido está incompleto ou desatualizado. Recarregue a página e tente de novo.' }, tipo)
    assert.deepEqual(await lerLinha(alvo), antes, tipo)
  }
})

test('PIX "Sim" forjado em conta cujo titular é CNPJ de loja de outra Rede (ativo ou não) é recusado; titular da própria Rede, ausente ou desconhecido, responde', async () => {
  const g = await semearRede('titular')
  const outra = await semearRede('outra')
  const inativa = await semearRede('inativa')
  await db.execute(sql`update cnpjs_grupo set ativo = false where grupo_id = ${inativa.grupoId}`)
  await converter(g.grupoId)
  for (const titular of [outra.cnpj, inativa.cnpj]) {
    const alvo = await semearLinha(g, { titularDocumento: titular })
    const antes = await lerLinha(alvo)
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })),
      { ok: false, erro: 'O pedido está incompleto ou desatualizado. Recarregue a página e tente de novo.' }, titular)
    assert.deepEqual(await lerLinha(alvo), antes, titular)
  }
  for (const titular of [g.cnpj, null, '12345678901', cnpjDeTeste()]) {
    const alvo = await semearLinha(g, { titularDocumento: titular })
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })), OK, String(titular))
  }
})

test('E16 no servidor: com PIX "Sim" no grupo H (outra Rede), G não recebe PIX "Sim" (frase com o nome de H) mas recebe Despesa "Sim"; o espelho vale em Despesas', async () => {
  const g = await semearRede('g16')
  const h = await semearRede('h16')
  await converter(g.grupoId)
  const conta = `conta-${randomUUID()}`
  await semearLinha(h, respondida({ contaMcpai: conta, pix: true }))
  const alvo = await semearLinha(g, { contaMcpai: conta })
  const antes = await lerLinha(alvo)
  const nomeH = await nomeDoGrupo(h.grupoId)

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })),
    { ok: false, erro: `Não salvo: esta conta já entra no PIX de ${nomeH}. Responda Não lá antes.` })
  assert.deepEqual(await lerLinha(alvo), antes)

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde: '2026-12-01' })), OK)
  assert.equal((await lerLinha(alvo)).despesa, true)

  // Agora é o H que tem Despesa "Sim" numa outra conta: G recebe a recusa de Despesas com o nome dele.
  const outraConta = `conta-${randomUUID()}`
  await semearLinha(h, respondida({ contaMcpai: outraConta, despesa: true }))
  const outraAlvo = await semearLinha(g, { contaMcpai: outraConta })
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, outraAlvo, resposta({ despesa: true, despesaDesde: '2026-12-01' })),
    { ok: false, erro: `Não salvo: esta conta já entra em Despesas de ${nomeH}. Responda Não lá antes.` })
  assert.equal((await lerLinha(outraAlvo)).despesa, false)
})

test('corrida: G e H pedem PIX "Sim" na mesma conta ao mesmo tempo; um grava e o outro recebe a frase da trava, sem erro', async () => {
  const g = await semearRede('g12')
  const h = await semearRede('h12')
  await converter(g.grupoId)
  await converter(h.grupoId)
  const conta = `conta-${randomUUID()}`
  const linhaG = await semearLinha(g, { contaMcpai: conta })
  const linhaH = await semearLinha(h, { contaMcpai: conta })

  // Uma sessão à parte trava as duas linhas: o pedido de G passa pela conferência (nenhum "Sim" gravado ainda) e espera no update, segurando a tranca
  // do "Sim" no PIX (`travarSimDoPix`). O de H espera por essa tranca, não pelas linhas: só vai conferir depois de G confirmar.
  const segura = await sessaoQueSegura(url!)
  try {
    await segura.travar('select id from open_finance_contas where id = any($1::uuid[]) for update', [[linhaG, linhaH]])
    const pedidoG = salvar(g.usuarios.admin_geral, g.grupoId, linhaG, resposta({ pix: true }))
    const esperandoG = await novoEsperando(segura, [segura.pid])
    const pedidoH = salvar(g.usuarios.admin_geral, h.grupoId, linhaH, resposta({ pix: true }))
    await novoEsperando(segura, [esperandoG])
    await segura.soltar()
    const [rG, rH] = await Promise.all([pedidoG, pedidoH])

    const [gravouG, gravouH] = [(await lerLinha(linhaG)).pix, (await lerLinha(linhaH)).pix]
    assert.equal(gravouG !== gravouH, true, 'só um dos dois grava')
    const [vencedor, perdedor] = gravouG ? [g, h] : [h, g]
    assert.deepEqual(gravouG ? [rG, rH] : [rH, rG], [OK, { ok: false, erro: `Não salvo: esta conta já entra no PIX de ${await nomeDoGrupo(vencedor.grupoId)}. Responda Não lá antes.` }])
    assert.equal((await logsDe(perdedor.grupoId)).length, 0)
  } finally {
    await segura.fim()
  }
})

test('a leitura do PR A risca a conta entre a tela abrir e o Salvar: o Salvar recusa e a data de ausência fica', async () => {
  const g = await semearRede('lida')
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrarSegredo('https://mcp.invalido.test/mcp/segredo-ficticio-lida')} where id = ${g.grupoId}`)
  const conta = (id: string) => ({ id, item_id: 'i', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', number: '1234', taxNumber: '11111111111111' })
  const [x, y] = [`conta-${randomUUID()}`, `conta-${randomUUID()}`]
  const ler = async (contas: string[]) => {
    falso?.restaurar()
    falso = instalarMcpaiFalso({ contas: { BANK: contas.map(conta) } } satisfies CenarioMcpai)
    assert.deepEqual(await lerContasDoGrupo(g.grupoId), { ok: true, situacao: 'lida' })
  }
  await ler([x, y])
  await converter(g.grupoId)
  const alvo = (await db.select().from(schema.openFinanceContas).where(eq(schema.openFinanceContas.contaMcpai, x)))[0].id
  await ler([y])
  const riscada = await lerLinha(alvo)
  assert.ok(riscada.ausenteDesde)

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })), { ok: false, erro: FRASE_SO_NAO })
  assert.deepEqual(await lerLinha(alvo), riscada)
})

test('Salvar e depois a leitura do PR A trazer a conta de novo: as respostas ficam e a leitura não é descartada por causa do Salvar', async () => {
  const g = await semearRede('depois')
  await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrarSegredo('https://mcp.invalido.test/mcp/segredo-ficticio-depois')} where id = ${g.grupoId}`)
  const id = `conta-${randomUUID()}`
  const ler = async () => {
    falso?.restaurar()
    falso = instalarMcpaiFalso({ contas: { BANK: [{ id, item_id: 'i', bank: 'Banco A', subtype: 'CHECKING_ACCOUNT', number: '1234', taxNumber: '11111111111111' }] } })
    return lerContasDoGrupo(g.grupoId)
  }
  assert.deepEqual(await ler(), { ok: true, situacao: 'lida' })
  await converter(g.grupoId)
  const alvo = (await db.select().from(schema.openFinanceContas).where(eq(schema.openFinanceContas.contaMcpai, id)))[0].id
  const lista = await lerLinha(alvo)

  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde: '2026-12-01', pix: true, custo: '0,5' })), OK)
  const salva = await lerLinha(alvo)
  // O Salvar não toca nas marcas da leitura: é o que impede a leitura seguinte de ser descartada como "mais nova".
  assert.deepEqual([salva.vistaEm, salva.ausenteDesde], [lista.vistaEm, lista.ausenteDesde])

  assert.deepEqual(await ler(), { ok: true, situacao: 'lida' })
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.despesa, depois.despesaDesde, depois.pix, depois.pixCustoTaxa, depois.respondidoPor], [true, '2026-12-01', true, '0.005000', g.usuarios.admin_geral])
  assert.ok(depois.vistaEm > lista.vistaEm)
})

test('duas abas salvam a mesma linha com respostas diferentes: vale a última e o log guarda as duas, a 2ª partindo da 1ª', async () => {
  const g = await semearRede('abas')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true, custo: '1' })), OK)
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde: '2026-12-02' })), OK)
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.pix, depois.despesa, depois.despesaDesde, depois.pixCustoTaxa], [false, true, '2026-12-02', '0.010000'])
  const logs = await logsDe(g.grupoId)
  assert.equal(logs.length, 2)
  const [primeiro, segundo] = logs.map(l => l.detalhe as { de: unknown; para: unknown })
  assert.deepEqual(segundo.de, primeiro.para)
})

test('E28: com a chave ligada só para o grupo da linha o Salvar grava; desligada nele (mesmo ligada no grupo ativo do menu e em outro grupo) ou em todos, recusa', async () => {
  const g = await semearRede('chave')
  const outro = await semearRede('chave-outro')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  const antes = await lerLinha(alvo)

  await ligarLiberacao(db, CHAVE, 'escolhidos', [outro.grupoId])
  cookieGrupo = outro.grupoId
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })), DESLIGADA)
  await desligarLiberacao(db, CHAVE)
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })), DESLIGADA)
  assert.deepEqual(await lerLinha(alvo), antes)

  await ligarLiberacao(db, CHAVE, 'escolhidos', [g.grupoId])
  cookieGrupo = outro.grupoId
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })), OK)
  assert.equal((await lerLinha(alvo)).pix, true)
})

test('P1: grupo ainda não convertido recusa com a frase da conversão e nada grava', async () => {
  const g = await semearRede('nao-convertido')
  const alvo = await semearLinha(g)
  const antes = await lerLinha(alvo)
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ pix: true })), { ok: false, erro: 'Converta este grupo antes de responder.' })
  assert.deepEqual(await lerLinha(alvo), antes)
  assert.equal((await logsDe(g.grupoId)).length, 0)
})

test('pedido forjado: cada outro papel, das Redes A e B, recebe a mesma recusa para linha real e inexistente, e nada grava', async () => {
  const papeis = ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor', 'mecanico']
  const a = await semearRede('a', ['admin_geral', ...papeis])
  const b = await semearRede('b', papeis)
  await converter(a.grupoId)
  await converter(b.grupoId)
  const alvo = await semearLinha(a)
  const antes = await lerLinha(alvo)
  for (const rede of [a, b]) {
    for (const papel of papeis) {
      for (const [grupoId, linhaId] of [[a.grupoId, alvo], [a.grupoId, randomUUID()], [b.grupoId, alvo], [randomUUID(), randomUUID()]]) {
        assert.deepEqual(await salvar(rede.usuarios[papel], grupoId, linhaId, resposta({ pix: true })), { ok: false, erro: 'Sem permissão' }, `${papel} ${grupoId === a.grupoId ? 'A' : 'outro'} ${linhaId === alvo ? 'real' : 'inexistente'}`)
      }
    }
  }
  assert.deepEqual(await lerLinha(alvo), antes)
  assert.equal((await logsDe(a.grupoId)).length, 0)
})

test('sem login o Salvar não grava', async () => {
  const g = await semearRede('sem-login')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  const antes = await lerLinha(alvo)
  await assert.rejects(salvar(null, g.grupoId, alvo, resposta({ pix: true })))
  assert.deepEqual(await lerLinha(alvo), antes)
})

test('linha de outro grupo (da mesma Rede e de outra), inexistente ou com id que não é UUID: "Conta não encontrada." e nada grava', async () => {
  const g = await semearRede('g19')
  const outraRede = await semearRede('r19')
  const mesmaRede = { ...(await semearGrupo(db, g.contaId, { prefixo: PREFIXO, nome: `irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })), contaId: g.contaId }
  await converter(g.grupoId)
  await converter(outraRede.grupoId)
  await converter(mesmaRede.grupoId)
  const [daMesmaRede, daOutraRede] = [await semearLinha(mesmaRede), await semearLinha(outraRede)]
  const antes = [await lerLinha(daMesmaRede), await lerLinha(daOutraRede)]
  for (const linhaId of [daMesmaRede, daOutraRede, randomUUID(), 'nao-e-um-uuid']) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, linhaId, resposta({ pix: true })), NAO_ENCONTRADA, linhaId)
  }
  assert.deepEqual([await lerLinha(daMesmaRede), await lerLinha(daOutraRede)], antes)
})

test('grupo inexistente ou que não é UUID: "Grupo não encontrado" e nada grava', async () => {
  const g = await semearRede('g-inex')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  const antes = await lerLinha(alvo)
  for (const grupoId of [randomUUID(), 'nao-e-um-uuid']) {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, grupoId, alvo, resposta({ pix: true })), { ok: false, erro: 'Grupo não encontrado' }, grupoId)
  }
  assert.deepEqual(await lerLinha(alvo), antes)
})

test('pedido com campos a mais (conta, autor, legado, titular, leitura, id do mcp.ai): só as 4 respostas e quem respondeu mudam', async () => {
  const g = await semearRede('g20')
  const outra = await semearRede('r20')
  await converter(g.grupoId)
  const alvo = await semearLinha(g, { titularDocumento: cnpjDeTeste() })
  const antes = await lerLinha(alvo)
  const forjado = {
    ...resposta({ pix: true, custo: '1' }), contaId: outra.contaId, grupoId: outra.grupoId, respondidoPor: outra.usuarios.admin_geral, respondidoEm: '1999-01-01',
    legadoPix: true, legadoDespesa: true, titularDocumento: '00000000000000', vistaEm: '1999-01-01', ausenteDesde: '1999-01-01', contaMcpai: 'outra-conta',
    banco: 'Outro', tipo: 'cartao', final: '9999', id: randomUUID(),
  }
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, forjado), OK)
  const depois = await lerLinha(alvo)
  assert.deepEqual([depois.pix, depois.pixCustoTaxa, depois.respondidoPor], [true, '0.010000', g.usuarios.admin_geral])
  const { pix: _a, pixCustoTaxa: _b, respondidoEm: _c, respondidoPor: _d, ...restoDepois } = depois
  const { pix: _e, pixCustoTaxa: _f, respondidoEm: _g, respondidoPor: _h, ...restoAntes } = antes
  assert.deepEqual(restoDepois, restoAntes)
})

test('o log registra uma opcao_grupo_alterada com a opção, a linha, o antes e o depois, sem conta do mcp.ai, titular, banco nem final', async () => {
  const g = await semearRede('log')
  await converter(g.grupoId)
  const titular = cnpjDeTeste()
  const contaDoBanco = `conta-${randomUUID()}`
  const alvo = await semearLinha(g, { contaMcpai: contaDoBanco, titularDocumento: titular, banco: 'Banco Reservado', final: '7788' })
  assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde: '2026-12-01', pix: true, custo: '0,80' })), OK)
  const logs = await logsDe(g.grupoId)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].usuario_id, g.usuarios.admin_geral)
  assert.deepEqual(logs[0].detalhe, {
    opcao: 'open_finance_resposta', linhaId: alvo,
    de: { pix: false, despesa: false, despesaDesde: null, custo: '0.000000' },
    para: { pix: true, despesa: true, despesaDesde: '2026-12-01', custo: '0.008000' },
  })
  const texto = JSON.stringify(logs[0].detalhe)
  for (const segredo of [contaDoBanco, titular, 'Banco Reservado', '7788']) assert.ok(!texto.includes(segredo), segredo)
})

test('despesa_desde grava o dia digitado, sem conversão', async () => {
  const g = await semearRede('brt')
  await converter(g.grupoId)
  const alvo = await semearLinha(g)
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-18T02:30:00Z') })
  try {
    assert.deepEqual(await salvar(g.usuarios.admin_geral, g.grupoId, alvo, resposta({ despesa: true, despesaDesde: '2026-12-17' })), OK)
  } finally {
    mock.timers.reset()
  }
  assert.equal((await lerLinha(alvo)).despesaDesde, '2026-12-17')
})
