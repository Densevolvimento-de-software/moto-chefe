import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { eq, inArray } from 'drizzle-orm'
import { NextRequest } from 'next/server'
import type { StockEntry } from '@/lib/api-leitura-entradas-estoque'
import { encodeStockEntryCursor } from '@/lib/api-leitura-entradas-estoque'
import { apiAcessos, apiChaves, apiLimite, historicoEstoque, lojas, modelos, motos, pedidosVenda, transferencias, vendas } from '@/lib/db/schema'
import { mockAfterDaResposta } from '@/test/after-resposta'
import { semearChaveDaApi, semearContaDaApi, semearLojaDaApi } from '@/test/api-leitura-semear'
import { apagarContasSemeadas, cnpjDeTeste, semearUsuario, type Base } from '@/test/semear-conta'

const dbUrl = process.env.TEST_DATABASE_URL
if (!dbUrl || !['localhost', '127.0.0.1'].includes(new URL(dbUrl).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa indicar um Postgres descartável local')
}
process.env.DATABASE_URL = dbUrl

const prefix = `AE815${randomUUID().slice(0, 6).toUpperCase()}`
const key = randomUUID()
const basePath = 'http://localhost/api/v1/entradas-estoque'
const accounts: string[] = []
const motorcycleIds: string[] = []
const modelIds: string[] = []
const userAgents: string[] = []
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' })

let db: typeof import('@/lib/db').db
let get: typeof import('./route').GET
let stockActions: typeof import('@/app/(dashboard)/estoque/[id]/actions')
let transferActions: typeof import('@/app/(dashboard)/transferencias/actions')
let changeStatus: typeof import('@/lib/mudar-status-moto').mudarStatusMoto
let waitForRecords: () => Promise<void>
let keyId: string | undefined
let base: Base
let origin: string, destination: string, unmarked: string, inactive: string, otherAccount: string
let auxiliary: string, destinationAuxiliary: string, administrator: string
let modelId: string, otherModelId: string

type Session = { id: string; papel: string; lojaId: string | null; contaId: string; gruposAcesso: string[]; grupoLiberado: null }
let session: Session
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => session } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
]

async function seedAccount(groupInactive = false) {
  const row = await semearContaDaApi(db, { prefixo: prefix, cnpj: cnpjDeTeste(), grupoInativo: groupInactive })
  accounts.push(row.contaId)
  return row
}

before(async () => {
  ;({ esperarRegistros: waitForRecords } = await mockAfterDaResposta())
  ;({ db } = await import('@/lib/db'))
  ;({ GET: get } = await import('./route'))
  stockActions = await import('@/app/(dashboard)/estoque/[id]/actions')
  transferActions = await import('@/app/(dashboard)/transferencias/actions')
  ;({ mudarStatusMoto: changeStatus } = await import('@/lib/mudar-status-moto'))
  ;({ id: keyId } = await semearChaveDaApi(db, key))
  base = await seedAccount()
  const inactiveBase = await seedAccount(true)
  const separateBase = await seedAccount()
  origin = await semearLojaDaApi(db, base.grupoId, `${prefix} origem`, { marcada: true })
  destination = await semearLojaDaApi(db, base.grupoId, `${prefix} destino`, { marcada: true })
  unmarked = await semearLojaDaApi(db, base.grupoId, `${prefix} fora da API`)
  inactive = await semearLojaDaApi(db, inactiveBase.grupoId, `${prefix} inativa`, { marcada: true })
  otherAccount = await semearLojaDaApi(db, separateBase.grupoId, `${prefix} outra Conta`)
  auxiliary = await semearUsuario(db, { ...base, lojaId: origin }, { papel: 'aux_adm', comConta: true, rotulo: 'origem' })
  destinationAuxiliary = await semearUsuario(db, { ...base, lojaId: destination }, { papel: 'aux_adm', comConta: true, rotulo: 'destino' })
  administrator = await semearUsuario(db, base, { papel: 'admin_geral', semLoja: true, comConta: true })

  for (const marca of ['Motochéfe', 'Outra marca']) {
    const [{ id }] = await db.insert(modelos).values({ marca, modelo: `${prefix} ${marca}`, categoria: 'autopropelido', potenciaW: '1000', motor: 'hub', velocidadeMax: '32' }).returning({ id: modelos.id })
    modelIds.push(id)
  }
  ;[modelId, otherModelId] = modelIds
})

after(async () => {
  try {
    if (!db) return
    await waitForRecords()
    if (userAgents.length > 0) await db.delete(apiAcessos).where(inArray(apiAcessos.userAgent, userAgents))
    if (keyId) {
      await db.delete(apiAcessos).where(eq(apiAcessos.chaveId, keyId))
      await db.delete(apiLimite).where(eq(apiLimite.chaveId, keyId))
      await db.delete(apiChaves).where(eq(apiChaves.id, keyId))
    }
    if (motorcycleIds.length > 0) {
      await db.delete(historicoEstoque).where(inArray(historicoEstoque.motoId, motorcycleIds))
      await db.delete(transferencias).where(inArray(transferencias.motoId, motorcycleIds))
      await db.delete(vendas).where(inArray(vendas.motoId, motorcycleIds))
      await db.delete(pedidosVenda).where(inArray(pedidosVenda.motoId, motorcycleIds))
      await db.delete(motos).where(inArray(motos.id, motorcycleIds))
    }
    if (modelIds.length > 0) await db.delete(modelos).where(inArray(modelos.id, modelIds))
    if (accounts.length > 0) await apagarContasSemeadas(db, { contaIds: accounts, prefixo: prefix })
  } finally {
    for (const effect of mocks) effect.restore()
    await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
  }
})

function signIn(id: string, papel: string, lojaId: string | null) {
  session = { id, papel, lojaId, contaId: base.contaId, gruposAcesso: [base.grupoId], grupoLiberado: null }
}

type MotorcycleInput = typeof motos.$inferInsert

async function seedMotorcycle(label: string, changes: Partial<MotorcycleInput> = {}) {
  const [row] = await db.insert(motos).values({
    chassi: `${prefix}${label}`, lojaId: origin, modeloId: modelId, status: 'caixa', cor: 'PRETO',
    notaFiscalEntrada: 'NF-815-SINTETICA', ...changes,
  }).returning({ id: motos.id, chassi: motos.chassi })
  motorcycleIds.push(row.id)
  return row
}

async function recordReceipt(motoId: string, option: Partial<typeof historicoEstoque.$inferInsert> = {}) {
  await db.insert(historicoEstoque).values({
    motoId, usuarioId: auxiliary, tipo: 'entrada', statusNovo: 'caixa', lojaDestinoId: origin,
    data: new Date('2026-11-01T01:30:00Z'), observacao: 'Observação privada sintética do fornecedor', ...option,
  })
}

async function request(cursor: string | null = null, token: string | null = key) {
  const url = new URL(basePath)
  if (cursor !== null) url.searchParams.set('cursor', cursor)
  const userAgent = `${prefix}-${randomUUID()}`
  userAgents.push(userAgent)
  const headers = new Headers({ 'user-agent': userAgent })
  if (token !== null) headers.set('Authorization', `Bearer ${token}`)
  return get(new NextRequest(url, { headers }))
}

async function readPage(chassi: string) {
  const response = await request(encodeStockEntryCursor(prefix))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const body = await response.json() as { entradas: StockEntry[]; proximaPagina: string | null }
  assert.deepEqual(Object.keys(body).sort(), ['entradas', 'proximaPagina'])
  return body.entradas.find(entry => entry.chassi === chassi)
}

test('a GET entrega apenas chassi, loja e o dia da entrada em Brasília', async () => {
  const motorcycle = await seedMotorcycle('RECEBIDA')
  await recordReceipt(motorcycle.id)
  assert.deepEqual(await readPage(motorcycle.chassi), {
    chassi: motorcycle.chassi, loja: { id: origin, nome: `${prefix} origem` }, dataEntrada: '2026-10-31',
  })
})

test('Chegou comprova a data e uma montagem posterior preserva a entrada', async () => {
  const motorcycle = await seedMotorcycle('CHEGADA', { status: 'em_transporte' })
  await recordReceipt(motorcycle.id, { statusNovo: 'em_transporte' })
  signIn(auxiliary, 'aux_adm', origin)
  assert.equal(await readPage(motorcycle.chassi), undefined)
  assert.deepEqual(await stockActions.marcarChegadaAction(motorcycle.id), { ok: true, dados: undefined })
  const entry = await readPage(motorcycle.chassi)
  assert.equal(entry?.dataEntrada, localDate.format(new Date()))
  await changeStatus({ motoId: motorcycle.id, novoStatus: 'montada', usuarioId: auxiliary, observacao: null })
  assert.deepEqual(await readPage(motorcycle.chassi), entry)
})

test('a resolução de garantia sem registro preserva a chegada à mesma loja', async () => {
  const motorcycle = await seedMotorcycle('GARANTIARESOLVIDA', { status: 'em_garantia' })
  await recordReceipt(motorcycle.id)
  signIn(auxiliary, 'aux_adm', origin)
  assert.equal(await readPage(motorcycle.chassi), undefined)
  assert.deepEqual(await stockActions.resolverGarantiaSemRegistroAction(motorcycle.id), { ok: true, dados: undefined })
  assert.equal((await readPage(motorcycle.chassi))?.dataEntrada, '2026-10-31')
})

test('transferência pendente e recusada preservam a origem e o aceite data a entrada no destino', async () => {
  const motorcycle = await seedMotorcycle('TRANSFERIDA', { status: 'montada' })
  await recordReceipt(motorcycle.id)
  signIn(destinationAuxiliary, 'aux_adm', destination)
  const transfer = { motoId: motorcycle.id, lojaOrigemId: origin, lojaDestinoId: destination, solicitadoPor: auxiliary }
  const [pending] = await db.insert(transferencias).values(transfer).returning({ id: transferencias.id })
  assert.equal((await readPage(motorcycle.chassi))?.dataEntrada, '2026-10-31')
  await transferActions.recusarTransferenciaAction(pending.id, 'Recusa de teste')
  assert.equal((await readPage(motorcycle.chassi))?.loja.id, origin)
  const [approved] = await db.insert(transferencias).values(transfer).returning({ id: transferencias.id })
  await transferActions.aceitarTransferenciaAction(approved.id)
  assert.deepEqual(await readPage(motorcycle.chassi), {
    chassi: motorcycle.chassi, loja: { id: destination, nome: `${prefix} destino` }, dataEntrada: localDate.format(new Date()),
  })
})

test('cancelamento sem chegada preserva a data e uma reentrada comprovada troca a data', async () => {
  const motorcycle = await seedMotorcycle('REENTRADA', { status: 'montada' })
  await recordReceipt(motorcycle.id)
  await recordReceipt(motorcycle.id, { tipo: 'saida', lojaOrigemId: origin, lojaDestinoId: null, statusNovo: null, data: new Date('2026-11-07T12:00:00Z') })
  await recordReceipt(motorcycle.id, { tipo: 'mudanca_status', statusAnterior: 'vendida', statusNovo: 'montada', data: new Date('2026-11-08T12:00:00Z') })
  assert.equal((await readPage(motorcycle.chassi))?.dataEntrada, '2026-10-31')
  await recordReceipt(motorcycle.id, { lojaOrigemId: origin, statusAnterior: 'vendida', data: new Date('2026-11-09T12:00:00Z') })
  assert.equal((await readPage(motorcycle.chassi))?.dataEntrada, '2026-11-09')
})

test('cancelar venda em uma loja anterior preserva pela GET a chegada comprovada na loja atual', async () => {
  const motorcycle = await seedMotorcycle('CANCELOUTRALOJA', { lojaId: destination, status: 'montada' })
  await recordReceipt(motorcycle.id, {
    lojaOrigemId: origin, lojaDestinoId: destination, data: new Date('2026-11-05T12:00:00Z'),
  })
  await recordReceipt(motorcycle.id, {
    tipo: 'mudanca_status', statusAnterior: 'vendida', statusNovo: 'montada',
    lojaDestinoId: origin, data: new Date('2026-11-06T12:00:00Z'),
  })
  assert.deepEqual(await readPage(motorcycle.chassi), {
    chassi: motorcycle.chassi, loja: { id: destination, nome: `${prefix} destino` }, dataEntrada: '2026-11-05',
  })
})

test('reatribuir A para B e de volta a A deixa a data nula sem nova chegada comprovada', async () => {
  const motorcycle = await seedMotorcycle('REATRIBUIDA')
  await recordReceipt(motorcycle.id)
  signIn(administrator, 'admin_geral', null)
  await stockActions.editarMotoAction(motorcycle.id, { lojaId: destination })
  await stockActions.editarMotoAction(motorcycle.id, { lojaId: origin })
  assert.deepEqual(await readPage(motorcycle.chassi), {
    chassi: motorcycle.chassi, loja: { id: origin, nome: `${prefix} origem` }, dataEntrada: null,
  })
})

test('trocas sem histórico e carimbo avulso não ressuscitam uma chegada; novo aceite volta a datar a entrada', async () => {
  const motorcycle = await seedMotorcycle('REATRIBUIDASEMHISTORICO')
  await recordReceipt(motorcycle.id, { revisaoLoja: 24 })
  const original = await readPage(motorcycle.chassi)
  assert.equal(original?.dataEntrada, '2026-10-31')

  await db.update(motos).set({ lojaId: origin, revisaoLoja: 24 }).where(eq(motos.id, motorcycle.id))
  assert.deepEqual(await readPage(motorcycle.chassi), original)
  await assert.rejects(db.transaction(async tx => {
    await tx.update(motos).set({ lojaId: destination }).where(eq(motos.id, motorcycle.id))
    throw new Error('Falha sintética antes do commit')
  }), /Falha sintética antes do commit/)
  assert.deepEqual(await readPage(motorcycle.chassi), original)

  await db.update(motos).set({ lojaId: destination }).where(eq(motos.id, motorcycle.id))
  await db.update(motos).set({ lojaId: origin }).where(eq(motos.id, motorcycle.id))
  await db.update(historicoEstoque).set({ revisaoLoja: 2 }).where(eq(historicoEstoque.motoId, motorcycle.id))
  assert.deepEqual(await readPage(motorcycle.chassi), { ...original, dataEntrada: null })

  signIn(destinationAuxiliary, 'aux_adm', destination)
  const [request] = await db.insert(transferencias).values({
    motoId: motorcycle.id, lojaOrigemId: origin, lojaDestinoId: destination, solicitadoPor: auxiliary,
  }).returning({ id: transferencias.id })
  await transferActions.aceitarTransferenciaAction(request.id)
  assert.deepEqual(await readPage(motorcycle.chassi), {
    chassi: motorcycle.chassi, loja: { id: destination, nome: `${prefix} destino` }, dataEntrada: localDate.format(new Date()),
  })
})

test('aceitar um pedido com origem obsoleta muda a loja e mantém a data nula', async () => {
  const motorcycle = await seedMotorcycle('PEDIDOOBSOLETO')
  const [request] = await db.insert(transferencias).values({
    motoId: motorcycle.id, lojaOrigemId: origin, lojaDestinoId: destination, solicitadoPor: auxiliary,
  }).returning({ id: transferencias.id })
  await db.update(motos).set({ lojaId: unmarked }).where(eq(motos.id, motorcycle.id))
  signIn(destinationAuxiliary, 'aux_adm', destination)
  await transferActions.aceitarTransferenciaAction(request.id)
  assert.deepEqual(await readPage(motorcycle.chassi), {
    chassi: motorcycle.chassi, loja: { id: destination, nome: `${prefix} destino` }, dataEntrada: null,
  })
})

test('a GET inclui só veículos físicos da marca e de lojas elegíveis e preserva data nula', async () => {
  const expected = await Promise.all([
    seedMotorcycle('SEMREGISTRO'), seedMotorcycle('RESERVADA', { status: 'montada', disponibilidade: 'reservada' }),
    seedMotorcycle('AGUARDANDO', { status: 'montada', disponibilidade: 'aguardando_aprovacao' }),
  ])
  const excluded = await Promise.all([
    seedMotorcycle('VENDIDA', { status: 'vendida' }), seedMotorcycle('TRANSPORTE', { status: 'em_transporte' }),
    seedMotorcycle('GARANTIA', { status: 'em_garantia' }), seedMotorcycle('EXTERNA', { somenteGarantia: true }),
    seedMotorcycle('ARQUIVADA', { arquivadaEm: new Date(), arquivadaPor: administrator, motivoArquivo: 'Retirada do estoque' }),
    seedMotorcycle('OUTRAMARCA', { modeloId: otherModelId }),
    seedMotorcycle('LOJAFORA', { lojaId: unmarked }), seedMotorcycle('GRUPOINATIVO', { lojaId: inactive }),
    seedMotorcycle('CONTASEMLOJAMARCADA', { lojaId: otherAccount }),
  ])
  const response = await request(encodeStockEntryCursor(prefix))
  assert.equal(response.status, 200)
  const body = await response.json() as { entradas: StockEntry[] }
  for (const motorcycle of expected) assert.equal(body.entradas.find(entry => entry.chassi === motorcycle.chassi)?.dataEntrada, null)
  for (const motorcycle of excluded) assert.equal(body.entradas.some(entry => entry.chassi === motorcycle.chassi), false)
})

test('a GET exclui venda vigente com status físico incoerente e preserva a reentrada de ciclo encerrado', async () => {
  const active = await seedMotorcycle('VENDAVIGENTE', { status: 'montada', disponibilidade: 'disponivel' })
  const returned = await seedMotorcycle('CICLOENCERRADO')
  for (const motorcycle of [active, returned]) {
    const storeId = motorcycle === active ? origin : destination
    const sellerId = motorcycle === active ? auxiliary : destinationAuxiliary
    const [order] = await db.insert(pedidosVenda).values({ lojaId: storeId, vendedorId: sellerId, motoId: motorcycle.id, status: 'efetivado' })
      .returning({ id: pedidosVenda.id })
    await db.insert(vendas).values({
      lojaId: storeId, motoId: motorcycle.id, pedidoVendaId: order.id, vendedorId: sellerId, efetivadoPor: sellerId,
      clienteNome: 'Cliente sintético', clienteCpf: '00000000000', valor: '800', formaPagamento: 'pix',
    })
    if (motorcycle === returned) {
      await recordReceipt(motorcycle.id, { lojaOrigemId: destination, referenciaTipo: 'pedido_venda', referenciaId: order.id })
    }
  }
  assert.equal(await readPage(active.chassi), undefined)
  assert.equal((await readPage(returned.chassi))?.dataEntrada, '2026-10-31')
})

test('a página seguinte reavalia a marcação da loja e mantém os demais chassis', async () => {
  const fixture = Array.from({ length: 503 }, (_, ix) => ({
    chassi: `${prefix}__${String(ix).padStart(4, '0')}`, lojaId: ix === 502 ? destination : origin,
    modeloId: modelId, status: 'caixa' as const, cor: 'PRETO', notaFiscalEntrada: 'NF-815-PAGINA',
  }))
  const rows = await db.insert(motos).values(fixture).returning({ id: motos.id })
  motorcycleIds.push(...rows.map(row => row.id))
  const pageStart = await request(encodeStockEntryCursor(`${prefix}__`))
  assert.equal(pageStart.status, 200)
  const first = await pageStart.json() as { entradas: StockEntry[]; proximaPagina: string | null }
  assert.deepEqual(first.entradas.map(entry => entry.chassi), fixture.slice(0, 500).map(row => row.chassi))
  assert.ok(first.proximaPagina)
  await db.update(lojas).set({ lojaMotochefe: false }).where(eq(lojas.id, origin))
  try {
    const pageEnd = await request(first.proximaPagina)
    assert.equal(pageEnd.status, 200)
    const end = await pageEnd.json() as { entradas: StockEntry[]; proximaPagina: string | null }
    assert.deepEqual(end.entradas.filter(entry => entry.chassi.startsWith(`${prefix}__`)).map(entry => entry.chassi), [fixture[502].chassi])
  } finally {
    await db.update(lojas).set({ lojaMotochefe: true }).where(eq(lojas.id, origin))
  }
})

test('chave faltante ou inválida recusa a leitura e cursor inválido retorna erro fixo', async () => {
  for (const token of [null, 'invalida']) {
    const response = await request(null, token)
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { codigo: 'acesso_negado', frase: 'Acesso negado.' })
  }
  const response = await request(encodeStockEntryCursor('\u0000'))
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { codigo: 'parametro_invalido', frase: 'Parâmetro inválido.' })
})
