// Teste de banco: Postgres descartável. Os totais continuam contando o CD (#631, PR4, C18, ADR-0030): a lista de lojas de filtro
// deixa o CD de fora, mas o estoque do painel, o estoque por loja e as Compras saem dos ids do grupo, que o trazem. Só a fronteira de
// fora é simulada (o cookie do grupo ativo); as consultas rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { PERSONAS, semearContaComCd, semearMotoDisponivel, sessaoDaPersona, type ContaComCd } from '@/test/semear-loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

type Db = typeof import('@/lib/db')
let db: Db['db']
let grupo: typeof import('./grupo')
let dashboard: typeof import('./queries/dashboard')
let compras: typeof import('./queries/compras')
let comCd: ContaComCd
let semCd: ContaComCd

before(async () => {
  ;({ db } = await import('@/lib/db'))
  grupo = await import('./grupo')
  dashboard = await import('./queries/dashboard')
  compras = await import('./queries/compras')
  comCd = await semearContaComCd(db, { prefixo: 'CD631J' })
  semCd = await semearContaComCd(db, { prefixo: 'CD631J', comCd: false })
  await semearMotoDisponivel(db, comCd, comCd.lojaId)
  await semearMotoDisponivel(db, comCd, comCd.cdId!)
  await semearMotoDisponivel(db, semCd, semCd.lojaId)
})

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const idsDe = (c: ContaComCd) =>
  grupo.listarLojaIdsDoGrupoAtivo(sessaoDaPersona(c, PERSONAS['admin_socio']) as Parameters<typeof grupo.listarLojaIdsDoGrupoAtivo>[0])
const HOJE = { dataInicio: '2026-12-01', dataFim: '2026-12-31' }

test('o estoque do painel conta a moto do CD junto com a da loja', async () => {
  const kpis = await dashboard.getKPIs({ ...HOJE, lojaId: await idsDe(comCd) })
  assert.equal(kpis.estoque, 2)
})

test('o estoque por loja traz o CD como uma linha, com a moto dele', async () => {
  const linhas = await dashboard.getEstoquePorLoja(await idsDe(comCd))
  assert.deepEqual(linhas.map(l => l.total), [1, 1])
  assert.ok(linhas.some(l => l.loja.startsWith('CD CD631J')), 'a linha do CD aparece')
})

test('as Compras contam a moto do CD no estoque do modelo', async () => {
  const grupos = await compras.listarDadosCompras(undefined, await idsDe(comCd))
  assert.deepEqual(grupos.map(g => g.totalEstoque), [2])
})

test('grupo sem CD: os mesmos totais, com a moto da loja só (C19)', async () => {
  const ids = await idsDe(semCd)
  assert.equal((await dashboard.getKPIs({ ...HOJE, lojaId: ids })).estoque, 1)
  assert.deepEqual((await dashboard.getEstoquePorLoja(ids)).map(l => l.total), [1])
  assert.deepEqual((await compras.listarDadosCompras(undefined, ids)).map(g => g.totalEstoque), [1])
})
