// Teste de banco: Postgres descartável (npm run test:db:local), como checklist-vendas.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearGrupo } from '@/test/semear-conta'
import { apagarVendasDasContas, semearContaComVendas, semearVendaComChecklists } from '@/test/semear-checklist'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let listarPendenciasChecklist: typeof import('@/lib/queries/pendencias-checklist')['listarPendenciasChecklist']
let metricasDasPendencias: typeof import('@/lib/pendencias-checklist')['metricasDasPendencias']
let escopoDeLojas: typeof import('@/lib/lojas-do-escopo')['escopoDeLojas']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarPendenciasChecklist } = await import('@/lib/queries/pendencias-checklist'))
  ;({ metricasDasPendencias } = await import('@/lib/pendencias-checklist'))
  ;({ escopoDeLojas } = await import('@/lib/lojas-do-escopo'))
})

after(async () => {
  if (contasSemeadas.length > 0) {
    await apagarVendasDasContas(db, contasSemeadas)
    await apagarContasSemeadas(db, { contaIds: contasSemeadas, prefixo: PREFIXO })
  }
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'PEN449'
const FREIOS = 'Freios em funcionamento'
const COM_NAO = { itens: { [FREIOS]: 'nao', 'Chave de ignição': 'ok' }, observacoes: '' }
const SEM_NAO = { itens: { [FREIOS]: 'ok', 'Chave de ignição': 'ok' }, observacoes: '' }
const DEPOIS = '2026-09-01T15:00:00Z'
const ANTES_DO_CORTE = '2026-08-11T15:00:00Z'
const ASSINADA = '2026-09-02T16:00:00Z'

const contasSemeadas: string[] = []
const semearConta = async () => {
  const c = await semearContaComVendas(db, { prefixo: PREFIXO, nome: randomUUID(), cnpj: randomUUID() })
  contasSemeadas.push(c.base.contaId)
  return c
}

test('C1: a lista e a métrica batem: três vendas com NÃO entram, a venda sem NÃO fica de fora', async () => {
  const c = await semearConta()
  const comNao = [1, 2, 3].map(() => semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] }))
  const semNao = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: SEM_NAO, assinadoEm: ASSINADA }] })
  const ids = await Promise.all(comNao)
  const lista = await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId])
  assert.deepEqual(lista.map(p => p.vendaId).sort(), [...ids].sort())
  assert.ok(!lista.some(p => p.vendaId === semNao))
  assert.ok(lista.every(p => p.itens.length === 1 && p.itens[0] === FREIOS))
  assert.deepEqual(metricasDasPendencias(lista), { comPendencia: 3, abertas: 3, tratadas: 0 })
})

test('C2: a Conta B não vê a pendência da Conta A, e a própria Conta A vê a dela (a lista não está vazia por engano)', async () => {
  const a = await semearConta()
  const b = await semearConta()
  const vendaA = await semearVendaComChecklists(db, a, { vendedorId: a.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  assert.deepEqual(await listarPendenciasChecklist(b.base.contaId, escopoDeLojas({ papel: 'aux_adm', lojaId: b.base.lojaId }, [])), [])
  assert.deepEqual((await listarPendenciasChecklist(a.base.contaId, [a.base.lojaId])).map(p => p.vendaId), [vendaA])
})

test('P5: loja de outra Conta forjada não vaza: a Conta B pede com a loja da A e recebe lista vazia', async () => {
  const a = await semearConta()
  const b = await semearConta()
  await semearVendaComChecklists(db, a, { vendedorId: a.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  assert.deepEqual(await listarPendenciasChecklist(b.base.contaId, [a.base.lojaId]), [])
  assert.equal((await listarPendenciasChecklist(a.base.contaId, [a.base.lojaId])).length, 1)
})

test('P4: respostas com itens fora do formato (texto, lista) não derrubam a consulta; a venda com NÃO válido segue na lista', async () => {
  const c = await semearConta()
  await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: { itens: 'texto' }, assinadoEm: ASSINADA }] })
  await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: { itens: ['nao'] }, assinadoEm: ASSINADA }] })
  const comNao = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  assert.deepEqual((await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId])).map(p => p.vendaId), [comNao])
})

test('C5: venda apagada pelo cancelamento sai da lista (o cancelamento apaga a linha, em apagar-venda.ts)', async () => {
  const c = await semearConta()
  const venda = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  assert.equal((await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId])).length, 1)
  await db.execute(sql`delete from documentos_assinatura where venda_id = ${venda}`)
  await db.execute(sql`delete from vendas where id = ${venda}`)
  assert.deepEqual(await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId]), [])
})

test('C4: venda de antes de 12/08 fica de fora, mesmo com NÃO; a de depois do corte entra', async () => {
  const c = await semearConta()
  const antes = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: ANTES_DO_CORTE, docs: [{ respostas: COM_NAO, assinadoEm: '2026-08-11T16:00:00Z' }] })
  const depois = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  assert.deepEqual((await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId])).map(p => p.vendaId), [depois])
  assert.ok(!(await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId])).some(p => p.vendaId === antes))
})

test('C6: checklist em papel mais recente tira a venda da lista; a venda com só a digital continua nela', async () => {
  const c = await semearConta()
  const comPapel = await semearVendaComChecklists(db, c, {
    vendedorId: c.vendedorA, dataVenda: DEPOIS,
    docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }, { modo: 'papel', respostas: null, assinadoEm: '2026-09-05T10:00:00Z' }],
  })
  const soDigital = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  const lista = await listarPendenciasChecklist(c.base.contaId, [c.base.lojaId])
  assert.deepEqual(lista.map(p => p.vendaId), [soDigital])
  assert.ok(!lista.some(p => p.vendaId === comPapel))
})

test('C11: aux_adm vê só a própria loja; admin do mesmo grupo vê as duas', async () => {
  const c = await semearConta()
  const outra = await semearGrupo(db, c.base.contaId, { prefixo: PREFIXO, nome: randomUUID(), cnpj: randomUUID() })
  const daLojaA = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }] })
  const daOutra = await semearVendaComChecklists(db, c, { vendedorId: c.vendedorA, dataVenda: DEPOIS, docs: [{ respostas: COM_NAO, assinadoEm: ASSINADA }], alvo: outra })
  const doAux = await listarPendenciasChecklist(c.base.contaId, escopoDeLojas({ papel: 'aux_adm', lojaId: c.base.lojaId }, []))
  assert.deepEqual(doAux.map(p => p.vendaId), [daLojaA])
  const doAdmin = await listarPendenciasChecklist(c.base.contaId, escopoDeLojas({ papel: 'admin_socio', lojaId: null }, [c.base.lojaId, outra.lojaId]))
  assert.deepEqual(doAdmin.map(p => p.vendaId).sort(), [daLojaA, daOutra].sort())
})
