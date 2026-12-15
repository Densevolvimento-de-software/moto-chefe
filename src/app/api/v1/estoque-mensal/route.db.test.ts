import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import { mockAfterDaResposta } from '@/test/after-resposta'
import { semearChaveDaApi, semearContaDaApi, semearLojaDaApi } from '@/test/api-leitura-semear'
import { apagarContasSemeadas, cnpjDeTeste } from '@/test/semear-conta'
import type { ModelStockBalance, toMonthlyStockClosure } from '@/lib/api-leitura-estoque-mensal'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let schema: typeof import('@/lib/db/schema')
let GET: typeof import('./route')['GET']
let waitForAccessLogs: () => Promise<void>

const ENDPOINT = '/api/v1/estoque-mensal'
const TOKEN = `estoque-mensal-813-${randomUUID()}`
const PERIOD = { de: '2026-11', ate: '2026-11' }
const MONTH = '2026-11-01'
const CUTOFF = new Date('2026-12-01T03:00:00.000Z')
const FIXTURE_PREFIX = 'EST813'
const accountIds: string[] = []
const storeIds: string[] = []
const userAgents: string[] = []
let keyId = ''
let mainGroupId: string
let stockedStore: string
let emptyStore: string
let uncoveredStore: string
let invalidClosureStore: string
let mismatchedStore: string
let unmarkedStore: string
let inactiveGroupStore: string
let inactiveAccountStore: string
let currentModelId: string

type StockClosure = ReturnType<typeof toMonthlyStockClosure>
type Body = { fechamentos?: StockClosure[]; proximaPagina?: string | null; codigo?: string; frase?: string }

async function requestClosure(params: Record<string, string> = PERIOD, token: string | null = TOKEN) {
  const ua = `est813-${randomUUID()}`
  userAgents.push(ua)
  const headers = new Headers({ 'user-agent': ua })
  if (token !== null) headers.set('authorization', `Bearer ${token}`)
  const req = new NextRequest(`http://localhost${ENDPOINT}?${new URLSearchParams(params)}`, { headers })
  const response = await GET(req)
  return { status: response.status, body: (await response.json()) as Body }
}

async function seedAccount(options: { grupoInativo?: boolean; desativada?: boolean } = {}) {
  const account = await semearContaDaApi(db, { prefixo: FIXTURE_PREFIX, cnpj: cnpjDeTeste(), ...options })
  accountIds.push(account.contaId)
  return account
}

async function seedStore(group: string, name: string, marked = true) {
  const id = await semearLojaDaApi(db, group, name, { marcada: marked, emailFabrica: 'api813@exemplo.invalid' })
  storeIds.push(id)
  return id
}

async function seedClosure(storeId: string, groupId: string, models: ModelStockBalance[]) {
  await db.insert(schema.monthlyStockClosures).values({
    storeId, groupId, month: MONTH, cutoffAt: CUTOFF, models,
  })
}

before(async () => {
  ;({ esperarRegistros: waitForAccessLogs } = await mockAfterDaResposta())
  ;({ db } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  ;({ GET } = await import('./route'))
  mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-15T12:00:00.000Z') })

  keyId = (await semearChaveDaApi(db, TOKEN)).id
  const accountA = await seedAccount()
  const accountB = await seedAccount()
  const disabledAccount = await seedAccount({ desativada: true })
  const inactiveGroup = await seedAccount({ grupoInativo: true })
  mainGroupId = accountA.grupoId
  stockedStore = await seedStore(mainGroupId, 'Loja Exemplo A')
  emptyStore = await seedStore(mainGroupId, 'Loja Exemplo Vazia')
  uncoveredStore = await seedStore(mainGroupId, 'Loja Exemplo Sem Fechamento')
  invalidClosureStore = await seedStore(mainGroupId, 'Loja Exemplo Fechamento Inválido')
  mismatchedStore = await seedStore(mainGroupId, 'Loja Exemplo com Grupo Divergente')
  unmarkedStore = await seedStore(accountB.grupoId, 'Loja Exemplo B', false)
  inactiveGroupStore = await seedStore(inactiveGroup.grupoId, 'Loja Exemplo Grupo Inativo')
  inactiveAccountStore = await seedStore(disabledAccount.grupoId, 'Loja Exemplo Conta Inativa')

  const sampleBalances = [
    { modelo: 'MODELO A', saldo: 2, campoInterno: 'Somente no banco' },
    { modelo: 'MODELO B', saldo: 3, campoInterno: 'Somente no banco' },
  ]
  await seedClosure(stockedStore, mainGroupId, sampleBalances)
  await seedClosure(emptyStore, mainGroupId, [])
  await seedClosure(invalidClosureStore, mainGroupId, [{ modelo: 'MODELO COM SALDO INVÁLIDO', saldo: -1 }])
  const restrictedModels = [{ modelo: 'MODELO DE OUTRA CONTA', saldo: 12 }]
  await seedClosure(mismatchedStore, accountB.grupoId, restrictedModels)
  await seedClosure(inactiveGroupStore, inactiveGroup.grupoId, restrictedModels)
  await seedClosure(inactiveAccountStore, disabledAccount.grupoId, restrictedModels)

  const [currentModel] = await db.insert(schema.modelos).values({
    marca: 'MotoChefe', modelo: 'MODELO EM ESTOQUE ATUAL', categoria: 'autopropelido',
    potenciaW: '1000', motor: 'hub', velocidadeMax: '32',
  }).returning({ id: schema.modelos.id })
  currentModelId = currentModel.id
  await db.insert(schema.motos).values({
    chassi: randomUUID(), modeloId: currentModelId, lojaId: uncoveredStore, cor: 'PRETO',
    notaFiscalEntrada: '1', status: 'caixa', disponibilidade: 'disponivel',
  })
})

after(async () => {
  mock.timers.reset()
  if (!db || !schema) return
  const { apiAcessos, apiChaves, apiLimite, monthlyStockClosures, modelos, motos } = schema
  await waitForAccessLogs()
  if (userAgents.length) await db.delete(apiAcessos).where(inArray(apiAcessos.userAgent, userAgents))
  if (keyId) {
    await db.delete(apiLimite).where(eq(apiLimite.chaveId, keyId))
    await db.delete(apiChaves).where(eq(apiChaves.id, keyId))
  }
  if (currentModelId) {
    await db.delete(motos).where(eq(motos.modeloId, currentModelId))
    await db.delete(modelos).where(eq(modelos.id, currentModelId))
  }
  if (storeIds.length) await db.delete(monthlyStockClosures).where(inArray(monthlyStockClosures.storeId, storeIds))
  if (accountIds.length) await apagarContasSemeadas(db, { contaIds: accountIds, prefixo: FIXTURE_PREFIX })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('consulta fechamentos comprovados, estoque zero e mês sem evidência no período pedido', async () => {
  const { status, body } = await requestClosure()
  assert.equal(status, 200)
  assert.deepEqual(body.fechamentos?.find(entry => entry.loja.id === stockedStore), {
    ano: 2026, mes: 11, loja: { id: stockedStore, nome: 'Loja Exemplo A' },
    status: 'comprovado', saldo: 5, modelos: [{ modelo: 'MODELO A', saldo: 2 }, { modelo: 'MODELO B', saldo: 3 }],
  })
  assert.deepEqual(body.fechamentos?.find(entry => entry.loja.id === emptyStore), {
    ano: 2026, mes: 11, loja: { id: emptyStore, nome: 'Loja Exemplo Vazia' },
    status: 'comprovado', saldo: 0, modelos: [],
  })
  assert.deepEqual(body.fechamentos?.find(entry => entry.loja.id === uncoveredStore), {
    ano: 2026, mes: 11, loja: { id: uncoveredStore, nome: 'Loja Exemplo Sem Fechamento' },
    status: 'indisponivel', saldo: null, modelos: null,
  })
  const otherMonth = await requestClosure({ de: '2026-10', ate: '2026-10' })
  assert.deepEqual(otherMonth.body.fechamentos?.find(entry => entry.loja.id === stockedStore), {
    ano: 2026, mes: 10, loja: { id: stockedStore, nome: 'Loja Exemplo A' },
    status: 'indisponivel', saldo: null, modelos: null,
  })
})

test('um fechamento incoerente fica indisponível sem ocultar outros fechamentos da página', async () => {
  const { status, body } = await requestClosure()
  assert.equal(status, 200)
  assert.equal(body.fechamentos?.find(entry => entry.loja.id === stockedStore)?.saldo, 5)
  assert.deepEqual(body.fechamentos?.find(entry => entry.loja.id === invalidClosureStore), {
    ano: 2026, mes: 11, loja: { id: invalidClosureStore, nome: 'Loja Exemplo Fechamento Inválido' },
    status: 'indisponivel', saldo: null, modelos: null,
  })
})

test('mês corrente fica fora das linhas mesmo quando a janela pedida é válida', async () => {
  assert.deepEqual(await requestClosure({ de: '2027-01', ate: '2027-01' }), {
    status: 200, body: { de: '2027-01', ate: '2027-01', fechamentos: [], proximaPagina: null },
  })
})

test('exclui lojas fora do escopo, inclusive quando faltaria fechamento', async () => {
  const { status, body } = await requestClosure({ ...PERIOD, lojaId: unmarkedStore })
  assert.equal(status, 200)
  assert.ok(body.fechamentos)
  const ids = body.fechamentos.map(entry => entry.loja.id)
  assert.ok(ids.includes(stockedStore))
  for (const hidden of [unmarkedStore, inactiveGroupStore, inactiveAccountStore]) assert.ok(!ids.includes(hidden))
  assert.deepEqual(body.fechamentos.find(entry => entry.loja.id === mismatchedStore), {
    ano: 2026, mes: 11, loja: { id: mismatchedStore, nome: 'Loja Exemplo com Grupo Divergente' },
    status: 'indisponivel', saldo: null, modelos: null,
  })
})

test('recusa chave ausente ou errada e devolve os erros de período e cursor da API', async () => {
  for (const token of [null, 'chave-incorreta']) {
    assert.deepEqual(await requestClosure(PERIOD, token), {
      status: 401, body: { codigo: 'acesso_negado', frase: 'Acesso negado.' },
    })
  }
  const otherMonth = Buffer.from(JSON.stringify({ a: 2026, m: 10, l: stockedStore })).toString('base64url')
  for (const params of [{ de: '2026-13', ate: '2026-13' }, { ...PERIOD, cursor: otherMonth }]) {
    assert.deepEqual(await requestClosure(params), {
      status: 400, body: { codigo: 'parametro_invalido', frase: 'Parâmetro inválido.' },
    })
  }
})

test('a página seguinte reaplica a marcação e mantém os modelos juntos em cada fechamento', async () => {
  const newStores = Array.from({ length: 506 }, (_, i) => ({
    id: `00000000-0813-4000-8000-${String(i).padStart(12, '0')}`,
    grupoId: mainGroupId, nome: `Loja Sintética EST813 ${i}`, cidade: 'Exemplo', endereco: 'Rua Exemplo', lojaMotochefe: true,
  }))
  const { monthlyStockClosures, lojas } = schema
  await db.insert(lojas).values(newStores)
  const newStoreIds = newStores.map(store => store.id)
  storeIds.push(...newStoreIds)
  await db.insert(monthlyStockClosures).values(newStores.map(store => ({
    storeId: store.id, groupId: mainGroupId, month: MONTH, cutoffAt: CUTOFF,
    models: [{ modelo: 'MODELO A', saldo: 1 }, { modelo: 'MODELO B', saldo: 2 }],
  })))

  const firstPage = await requestClosure()
  assert.equal(firstPage.status, 200)
  assert.equal(firstPage.body.fechamentos?.length, 500)
  assert.ok(firstPage.body.proximaPagina)
  const lastClosure = firstPage.body.fechamentos?.at(-1)
  assert.ok(lastClosure && newStoreIds.includes(lastClosure.loja.id))
  const afterCursor = newStoreIds.filter(id => id > lastClosure.loja.id)
  assert.ok(afterCursor.length > 1)
  const removed = [lastClosure.loja.id, afterCursor[0]]
  await db.update(lojas).set({ lojaMotochefe: false }).where(inArray(lojas.id, removed))

  const entries: StockClosure[] = []
  const visitedCursors = new Set<string>()
  let cursor: string | null = firstPage.body.proximaPagina
  while (cursor !== null) {
    assert.ok(!visitedCursors.has(cursor))
    visitedCursors.add(cursor)
    const page = await requestClosure({ ...PERIOD, cursor })
    assert.equal(page.status, 200)
    assert.ok(page.body.fechamentos)
    assert.ok(page.body.proximaPagina !== undefined)
    entries.push(...page.body.fechamentos)
    cursor = page.body.proximaPagina
  }
  assert.ok(entries.every(entry => !removed.includes(entry.loja.id)))
  const fixtureEntries = entries.filter(entry => newStoreIds.includes(entry.loja.id))
  assert.deepEqual(fixtureEntries.map(entry => entry.loja.id), afterCursor.slice(1))
  for (const entry of fixtureEntries) {
    assert.deepEqual(entry.modelos, [{ modelo: 'MODELO A', saldo: 1 }, { modelo: 'MODELO B', saldo: 2 }])
  }
})
