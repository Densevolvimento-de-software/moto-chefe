// Teste de banco: Postgres descartável. A lista de lojas de filtro e seletor deixa o CD de fora por padrão, e a tela em que ele
// aparece pede `comCd` (#631, PR4, ADR-0030). A lista de ids, que é a de permissão e de total, sempre conta o CD. O CD é semeado
// direto (tipo 'cd', sem CNPJ). Só a fronteira de fora é simulada: o cookie do grupo ativo.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { PERSONAS, semearContaComCd, sessaoDaPersona, type ContaComCd } from '@/test/semear-loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

type Db = typeof import('@/lib/db')
let db: Db['db']
let grupo: typeof import('./grupo')
const PREFIXO = 'CD631P'
let comCd: ContaComCd
let semCd: ContaComCd
let outraConta: ContaComCd

before(async () => {
  ;({ db } = await import('@/lib/db'))
  grupo = await import('./grupo')
  comCd = await semearContaComCd(db, { prefixo: PREFIXO })
  semCd = await semearContaComCd(db, { prefixo: PREFIXO, comCd: false })
  outraConta = await semearContaComCd(db, { prefixo: PREFIXO })
})

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const quem = (c: ContaComCd, persona: keyof typeof PERSONAS) => sessaoDaPersona(c, PERSONAS[persona]) as Parameters<typeof grupo.listarLojasDoGrupoAtivo>[0]
const ids = (lojas: { id: string }[]) => lojas.map(l => l.id).sort()

test('sem pedir o CD, a lista traz só a loja comum, e cada linha diz o tipo da loja', async () => {
  const lojas = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm'))
  assert.deepEqual(lojas.map(l => [l.id, l.tipo]), [[comCd.lojaId, 'loja']])
})

test('com comCd, a lista traz a loja e o CD, cada um com o seu tipo', async () => {
  const lojas = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm'), { comCd: true })
  assert.deepEqual(ids(lojas), ids([{ id: comCd.lojaId }, { id: comCd.cdId! }]))
  assert.equal(lojas.find(l => l.id === comCd.cdId)?.tipo, 'cd')
  assert.equal(lojas.find(l => l.id === comCd.lojaId)?.tipo, 'loja')
})

test('o CD fica de fora também com somenteAtivas desligado, e entra de novo com comCd', async () => {
  const sem = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm'), { somenteAtivas: false })
  assert.deepEqual(ids(sem), [comCd.lojaId])
  const com = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm'), { somenteAtivas: false, comCd: true })
  assert.deepEqual(ids(com), ids([{ id: comCd.lojaId }, { id: comCd.cdId! }]))
})

test('quem tem o CD como loja vê a mesma lista: sem o CD por padrão, com ele em comCd', async () => {
  const sem = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm com o CD como loja'))
  assert.deepEqual(ids(sem), [comCd.lojaId])
  const com = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm com o CD como loja'), { comCd: true })
  assert.deepEqual(ids(com), ids([{ id: comCd.lojaId }, { id: comCd.cdId! }]))
})

test('a lista de ids, que serve a permissão e aos totais, sempre traz o CD (C17)', async () => {
  const todos = await grupo.listarLojaIdsDoGrupoAtivo(quem(comCd, 'aux_adm'))
  assert.deepEqual([...todos].sort(), ids([{ id: comCd.lojaId }, { id: comCd.cdId! }]))
})

test('grupo sem CD: a lista é a mesma com e sem comCd, e os ids são os de hoje (C19)', async () => {
  const sem = await grupo.listarLojasDoGrupoAtivo(quem(semCd, 'aux_adm'))
  const com = await grupo.listarLojasDoGrupoAtivo(quem(semCd, 'aux_adm'), { comCd: true })
  assert.deepEqual(ids(sem), [semCd.lojaId])
  assert.deepEqual(com, sem)
  assert.deepEqual(await grupo.listarLojaIdsDoGrupoAtivo(quem(semCd, 'aux_adm')), [semCd.lojaId])
})

test('o CD de outra Conta nunca aparece, nem com comCd (C21)', async () => {
  for (const opcoes of [undefined, { comCd: true }, { somenteAtivas: false, comCd: true }]) {
    const lojas = await grupo.listarLojasDoGrupoAtivo(quem(comCd, 'aux_adm'), opcoes)
    assert.ok(!ids(lojas).includes(outraConta.cdId!), JSON.stringify(opcoes))
    assert.ok(!ids(lojas).includes(outraConta.lojaId), JSON.stringify(opcoes))
  }
  assert.ok(!(await grupo.listarLojaIdsDoGrupoAtivo(quem(comCd, 'aux_adm'))).includes(outraConta.cdId!))
})
