// Teste de banco do sync de Despesas com conta de outro CNPJ liberada por id (#400, ADR-0023) e atrás da
// Liberação gradual `despesas_conta_outro_cnpj` (#401).
// Roda `sincronizarSaidas` de verdade, no Postgres descartável, com a credencial lida do banco; só a rede (fetch)
// é falsa. Prova o que ficou gravado em `despesas_open_finance` de cada grupo, não o caminho interno.
import { after, afterEach, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray, sql } from 'drizzle-orm'
import { semearContaBase } from '@/test/semear-conta'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)
const GLOBAL = 'https://api.mcp.ai/global/token-global-ficticio'
const envOriginal = process.env.MCPAI_ENDPOINT_URL
process.env.MCPAI_ENDPOINT_URL = GLOBAL

let db: typeof import('@/lib/db')['db']
let schema: typeof import('@/lib/db/schema')
let cifrar: typeof import('@/lib/cripto')['cifrar']
let sincronizarSaidas: typeof import('@/app/(dashboard)/despesas/open-finance')['sincronizarSaidas']
let zerarMemoria: () => void
let soltarTrava: () => Promise<void>
const CHAVE = 'despesas_conta_outro_cnpj'
before(async () => {
  ;({ db } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ cifrar } = await import('@/lib/cripto'))
  ;({ sincronizarSaidas } = await import('@/app/(dashboard)/despesas/open-finance'))
  ;({ zerarMemoriaDasLiberacoes: zerarMemoria } = await import('@/lib/liberacao-gradual'))
  soltarTrava = await travarChaveDeTeste()
})

// A chave nasce desligada em cada teste (sem linha no banco); `grupo()` liga para o grupo que cria.
const ligados = new Set<string>()
async function gravarLiberacao(estado: 'desligada' | 'escolhidos' | 'todos') {
  await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE}`)
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, ${estado})`)
  for (const grupoId of ligados) await db.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${CHAVE}, ${grupoId})`)
  zerarMemoria()
}
async function desligarTudo() {
  ligados.clear()
  await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE}`)
  zerarMemoria()
}
beforeEach(desligarTudo)

const fetchOriginal = globalThis.fetch
afterEach(() => { globalThis.fetch = fetchOriginal })
after(async () => {
  await desligarTudo()
  await soltarTrava()
  if (envOriginal === undefined) delete process.env.MCPAI_ENDPOINT_URL
  else process.env.MCPAI_ENDPOINT_URL = envOriginal
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const BANCO_X = 'Banco X Empresas'
const INICIO = new Date('2026-09-01T03:00:00.000Z')
const ANTES = '2026-08-31T12:00:00.000Z'
const DEPOIS = '2026-09-02T12:00:00.000Z'

const cnpjNovo = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

type Conta = { id: string; item_id?: string; bank: string; subtype: string; taxNumber: string; name: string }
type Saida = { id: string; date: string; amount: string; type: string; operationType: string; description: string }
type Conexao = { contas: Conta[]; saidas: Record<string, Saida[]> }

const debito = (id: string, date: string): Saida => ({ id, date, amount: '-10.00', type: 'DEBIT', operationType: 'PIX', description: 'PIX ficticio' })
const credito = (id: string, date: string): Saida => ({ ...debito(id, date), amount: '10.00', type: 'CREDIT' })
const corrente = (id: string, taxNumber: string, bank = BANCO_X): Conta => ({ id, bank, subtype: 'CHECKING_ACCOUNT', taxNumber, name: id })

const json = (corpo: unknown, sessao?: string) => new Response(
  `event: message\ndata: ${JSON.stringify(corpo)}\n\n`,
  { headers: sessao ? { 'mcp-session-id': sessao } : {} },
)

/** mcp.ai falso: cada URL (a chave de cada grupo) enxerga a sua conexão. */
function mcpFalso(conexoes: Record<string, Conexao>): { extratosLidos: string[] } {
  // O que sai pela fronteira de rede: ler o extrato de uma conta já é a quebra de isolamento, mesmo que a saída não seja gravada.
  const extratosLidos: string[] = []
  globalThis.fetch = (async (alvo: string | URL, init?: RequestInit) => {
    const conexao = conexoes[String(alvo)]
    if (!conexao) throw new Error('chamada ao mcp.ai falso com URL desconhecida')
    const corpo = JSON.parse(String(init?.body ?? '{}')) as { id: number; method: string; params?: { name?: string; arguments?: { account_id?: string } } }
    if (corpo.method === 'initialize') return json({ jsonrpc: '2.0', id: corpo.id, result: {} }, 's1')
    const texto = (payload: unknown) => ({ jsonrpc: '2.0', id: corpo.id, result: { content: [{ text: JSON.stringify(payload) }] } })
    switch (corpo.params?.name) {
      case 'openfinance_force_sync': return json({ jsonrpc: '2.0', id: corpo.id, result: {} })
      case 'openfinance_list_accounts': return json(texto({ results: conexao.contas }))
      case 'openfinance_list_transactions': {
        extratosLidos.push(corpo.params.arguments?.account_id ?? '')
        const txs = conexao.saidas[corpo.params.arguments?.account_id ?? ''] ?? []
        return json(texto({ total: txs.length, totalPages: 1, results: txs }))
      }
      default: throw new Error(`chamada inesperada ao mcp.ai falso: ${corpo.params?.name ?? corpo.method}`)
    }
  }) as typeof fetch
  return { extratosLidos }
}

/** Grupo novo; `chave` nula = sem chave própria (cai na chave global da env, de outra empresa). Com a Liberação ligada para ele, salvo `ligada: false`. */
async function grupo(chave: string | null, { ligada = true } = {}) {
  const cnpj = cnpjNovo()
  const base = await semearContaBase(db, { prefixo: 'OFC400', nome: randomUUID(), cnpj })
  if (chave) await db.execute(sql`update grupos set mcpai_endpoint_url = ${cifrar(chave)} where id = ${base.grupoId}`)
  if (ligada) {
    ligados.add(base.grupoId)
    await gravarLiberacao('escolhidos')
  }
  return { cnpj, grupoId: base.grupoId }
}

const chaveNova = () => `https://api.mcp.ai/${randomUUID()}/token-ficticio`
const idNovo = (rotulo: string) => `${rotulo}-${randomUUID()}`

const liberarPorConta = (grupoId: string, contaId: string, inicioEm = INICIO) =>
  db.insert(schema.openFinanceContasDespesa).values({ grupoId, banco: BANCO_X, contaId, inicioEm })
const liberarPorBanco = (grupoId: string) =>
  db.insert(schema.openFinanceContasDespesa).values({ grupoId, banco: BANCO_X, inicioEm: null })

async function sincronizar(g: { cnpj: string; grupoId: string }) {
  const r = await sincronizarSaidas({ id: g.grupoId, cnpj: g.cnpj }, 'forcado')
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
}

/** Ids de transação gravados no grupo, só entre os que o teste conhece (nunca o total da tabela). */
async function gravadas(grupoId: string, conhecidas: string[]): Promise<string[]> {
  const linhas = await db.select({ id: schema.despesasOpenFinance.transacaoId }).from(schema.despesasOpenFinance)
    .where(eq(schema.despesasOpenFinance.grupoId, grupoId))
  return linhas.map(l => l.id).filter(id => conhecidas.includes(id)).sort()
}

test('conta de outro CNPJ liberada por id, com chave própria: entra só a saída de débito a partir do início', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const z = idNovo('conta-z')
  const [zAntes, zDepois, zCredito] = [idNovo('tx'), idNovo('tx'), idNovo('tx')]
  await liberarPorConta(g.grupoId, z)
  mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zAntes, ANTES), debito(zDepois, DEPOIS), credito(zCredito, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [zAntes, zDepois, zCredito]), [zDepois])
})

test('outra conta do mesmo banco na mesma conexão, não liberada, não entra', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const [z, w] = [idNovo('conta-z'), idNovo('conta-w')]
  const [zTx, wTx] = [idNovo('tx'), idNovo('tx')]
  await liberarPorConta(g.grupoId, z)
  const mcp = mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo()), corrente(w, cnpjNovo())], saidas: { [z]: [debito(zTx, DEPOIS)], [w]: [debito(wTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [zTx, wTx]), [zTx])
  assert.deepEqual(mcp.extratosLidos, [z])
})

test('chave global: a conta de outro CNPJ não entra, mesmo gravada', async () => {
  const g = await grupo(null)
  const z = idNovo('conta-z')
  const zTx = idNovo('tx')
  await liberarPorConta(g.grupoId, z)
  const mcp = mcpFalso({ [GLOBAL]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [zTx]), [])
  assert.deepEqual(mcp.extratosLidos, [])
})

test('linha por banco inteiro não traz a conta de outro CNPJ antes do início dela', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const z = idNovo('conta-z')
  const [zAntes, zDepois] = [idNovo('tx'), idNovo('tx')]
  await liberarPorBanco(g.grupoId)
  await liberarPorConta(g.grupoId, z)
  mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zAntes, ANTES), debito(zDepois, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [zAntes, zDepois]), [zDepois])
})

test('liberação por banco dos grupos atuais segue igual: conta do CNPJ do grupo entra, a de outro CNPJ não', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const propria = idNovo('conta-propria')
  const alheia = idNovo('conta-alheia')
  const [pTx, aTx] = [idNovo('tx'), idNovo('tx')]
  await liberarPorBanco(g.grupoId)
  mcpFalso({ [chave]: { contas: [corrente(propria, g.cnpj), corrente(alheia, cnpjNovo())], saidas: { [propria]: [debito(pTx, ANTES)], [alheia]: [debito(aTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [pTx, aTx]), [pTx])
})

test('sem nenhuma linha por conta: conta de outro CNPJ não entra', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const alheia = idNovo('conta-alheia')
  const aTx = idNovo('tx')
  const mcp = mcpFalso({ [chave]: { contas: [corrente(alheia, cnpjNovo())], saidas: { [alheia]: [debito(aTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [aTx]), [])
  assert.deepEqual(mcp.extratosLidos, [])
})

test('Conta B: a conta liberada para A é recusada em B, e o sync de B não grava nem tira nada de A', async () => {
  const [chaveA, chaveB] = [chaveNova(), chaveNova()]
  const [a, b] = [await grupo(chaveA), await grupo(chaveB)]
  const z = idNovo('conta-z')
  const zTx = idNovo('tx')
  const conexao: Conexao = { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zTx, DEPOIS)] } }
  await liberarPorConta(a.grupoId, z)
  // A mesma conexão enxergada pelas duas chaves: o único freio entre B e a conta de A é a liberação.
  const mcp = mcpFalso({ [chaveA]: conexao, [chaveB]: conexao })

  await assert.rejects(liberarPorConta(b.grupoId, z), (erro: { cause?: { code?: string } }) => erro.cause?.code === '23505')
  await sincronizar(b)
  assert.deepEqual(await gravadas(b.grupoId, [zTx]), [])
  assert.deepEqual(mcp.extratosLidos, [])
  await sincronizar(a)
  assert.deepEqual(await gravadas(a.grupoId, [zTx]), [zTx])
  await sincronizar(b)
  assert.deepEqual(await gravadas(b.grupoId, [zTx]), [])
  const linhasDeA = await db.select({ contaId: schema.openFinanceContasDespesa.contaId }).from(schema.openFinanceContasDespesa)
    .where(inArray(schema.openFinanceContasDespesa.grupoId, [a.grupoId, b.grupoId]))
  assert.deepEqual(linhasDeA, [{ contaId: z }])
})

test('id liberado que é o da credencial (item) não abre as contas da conexão: só vale como id de conta', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const item = idNovo('item')
  const alheia = idNovo('conta-alheia')
  const aTx = idNovo('tx')
  await liberarPorConta(g.grupoId, item)
  const mcp = mcpFalso({ [chave]: { contas: [{ ...corrente(alheia, cnpjNovo()), item_id: item }], saidas: { [alheia]: [debito(aTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [aTx]), [])
  assert.deepEqual(mcp.extratosLidos, [])
})

test('id liberado que o mcp.ai não lista: o sync segue sem erro, nada é gravado e nenhum extrato é pedido', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const alheia = idNovo('conta-alheia')
  const aTx = idNovo('tx')
  await liberarPorConta(g.grupoId, idNovo('conta-que-nao-existe'))
  const mcp = mcpFalso({ [chave]: { contas: [corrente(alheia, cnpjNovo())], saidas: { [alheia]: [debito(aTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [aTx]), [])
  assert.deepEqual(mcp.extratosLidos, [])
})

test('chave desligada: a linha por conta gravada é ignorada, nada é gravado e nenhum extrato é pedido', async () => {
  const chave = chaveNova()
  const g = await grupo(chave, { ligada: false })
  const z = idNovo('conta-z')
  const zTx = idNovo('tx')
  await liberarPorConta(g.grupoId, z)
  const mcp = mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [zTx]), [])
  assert.deepEqual(mcp.extratosLidos, [])
})

test('chave ligada só para outro grupo: o grupo fora da lista segue como hoje, mesmo com linha por conta gravada', async () => {
  const [chaveA, chaveB] = [chaveNova(), chaveNova()]
  const [a, b] = [await grupo(chaveA), await grupo(chaveB, { ligada: false })]
  const [z, z2] = [idNovo('conta-z'), idNovo('conta-z2')]
  const [zTx, z2Tx] = [idNovo('tx'), idNovo('tx')]
  await liberarPorConta(a.grupoId, z)
  await liberarPorConta(b.grupoId, z2)
  const mcp = mcpFalso({
    [chaveA]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zTx, DEPOIS)] } },
    [chaveB]: { contas: [corrente(z2, cnpjNovo())], saidas: { [z2]: [debito(z2Tx, DEPOIS)] } },
  })
  await sincronizar(a)
  await sincronizar(b)
  assert.deepEqual(await gravadas(a.grupoId, [zTx, z2Tx]), [zTx])
  assert.deepEqual(await gravadas(b.grupoId, [zTx, z2Tx]), [])
  assert.deepEqual(mcp.extratosLidos, [z])
})

test('chave desligada: a liberação por banco inteiro segue igual, a conta própria entra e a de outro CNPJ não', async () => {
  const chave = chaveNova()
  const g = await grupo(chave, { ligada: false })
  const [propria, alheia] = [idNovo('conta-propria'), idNovo('conta-alheia')]
  const [pTx, aTx] = [idNovo('tx'), idNovo('tx')]
  await liberarPorBanco(g.grupoId)
  await liberarPorConta(g.grupoId, alheia)
  const mcp = mcpFalso({ [chave]: { contas: [corrente(propria, g.cnpj), corrente(alheia, cnpjNovo())], saidas: { [propria]: [debito(pTx, DEPOIS)], [alheia]: [debito(aTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [pTx, aTx]), [pTx])
  assert.deepEqual(mcp.extratosLidos, [propria])
})

test('chave ligada para todos: o grupo que nunca foi escolhido também importa a conta liberada', async () => {
  const chave = chaveNova()
  const g = await grupo(chave, { ligada: false })
  const z = idNovo('conta-z')
  const zTx = idNovo('tx')
  await liberarPorConta(g.grupoId, z)
  await gravarLiberacao('todos')
  mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(zTx, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [zTx]), [zTx])
})

test('desligar a chave depois de importar: o que entrou fica e a saída nova da conta não entra', async () => {
  const chave = chaveNova()
  const g = await grupo(chave)
  const z = idNovo('conta-z')
  const [antiga, nova] = [idNovo('tx'), idNovo('tx')]
  await liberarPorConta(g.grupoId, z)
  mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(antiga, DEPOIS)] } } })
  await sincronizar(g)
  await desligarTudo()
  const mcp = mcpFalso({ [chave]: { contas: [corrente(z, cnpjNovo())], saidas: { [z]: [debito(antiga, DEPOIS), debito(nova, DEPOIS)] } } })
  await sincronizar(g)
  assert.deepEqual(await gravadas(g.grupoId, [antiga, nova]), [antiga])
  assert.deepEqual(mcp.extratosLidos, [])
})
