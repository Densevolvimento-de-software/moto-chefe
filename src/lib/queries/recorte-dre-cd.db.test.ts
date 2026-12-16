// Teste de banco: Postgres descartável. O recorte do DRE com um CD no grupo (#631, PR4, ADR-0030): o seletor de loja não oferece o CD,
// mas o total soma a despesa antiga lançada na loja que hoje é CD, o mesmo que somava quando ela era loja. Só a fronteira de fora é
// simulada (o cookie do grupo ativo); lojas, grupo ativo e DRE rodam de verdade.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearDespesa } from '@/test/semear-despesas'
import { semearLoja } from '@/test/semear-conta'
import { PERSONAS, semearContaComCd, sessaoDaPersona, type ContaComCd } from '@/test/semear-loja-cd'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

const mocks = [mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })]

type Db = typeof import('@/lib/db')
let db: Db['db']
let recorteDoGrupo: typeof import('./recorte-dre')['recorteDoGrupo']
let colunasDoMes: typeof import('./dre')['colunasDoMes']
const OUTUBRO = { ano: 2026, mes: 10 }
let comCd: ContaComCd
let aLojaVirouCd: ContaComCd
let lojaAntiga: string

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ recorteDoGrupo } = await import('./recorte-dre'))
  ;({ colunasDoMes } = await import('./dre'))
  comCd = await semearContaComCd(db, { prefixo: 'CD631Q' })
  aLojaVirouCd = await semearContaComCd(db, { prefixo: 'CD631Q', comCd: false })
  lojaAntiga = await semearLoja(db, aLojaVirouCd.grupoId, 'Segunda loja CD631Q')
  for (const c of [comCd, aLojaVirouCd]) {
    await db.execute(sql`insert into categorias_despesa (grupo_id, nome, grupo_dre, conta_como_despesa) values (${c.grupoId}, 'Aluguel', 'ocupacao', true)`)
  }
  // Mesmas duas despesas nos dois grupos: R$ 40 na loja e R$ 25 na outra, que num grupo é uma loja e no outro é o CD.
  const lancar = (c: ContaComCd, lojaId: string, valor: string) =>
    semearDespesa(db, { grupoId: c.grupoId, usuarioId: c.usuarioIds[PERSONAS['aux_adm'].chave], categoria: 'Aluguel', lojaId, valor, data: '2026-10-07' })
  await lancar(comCd, comCd.lojaId, '40.00')
  await lancar(comCd, comCd.cdId!, '25.00')
  await lancar(aLojaVirouCd, aLojaVirouCd.lojaId, '40.00')
  await lancar(aLojaVirouCd, lojaAntiga, '25.00')
})

after(async () => {
  for (const m of mocks) m.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const quem = (c: ContaComCd) => sessaoDaPersona(c, PERSONAS['admin_socio']) as Parameters<typeof recorteDoGrupo>[0]
const totalDe = async (c: ContaComCd, lojaIds: string[]) =>
  (await colunasDoMes({ grupoId: c.grupoId, lojaIds, ...OUTUBRO })).colunas.find(col => col.chave === '__total')?.entrada.despesasPorGrupo

test('o seletor do DRE não oferece o CD, e a loja comum continua nele', async () => {
  const { lojas } = await recorteDoGrupo(quem(comCd))
  assert.deepEqual(lojas.map(l => l.id), [comCd.lojaId])
})

test('o total do DRE soma a despesa antiga do CD: é o mesmo total de quando a loja era loja', async () => {
  const recorte = await recorteDoGrupo(quem(comCd))
  const antes = await recorteDoGrupo(quem(aLojaVirouCd))
  assert.deepEqual(await totalDe(comCd, recorte.lojaIds), { ocupacao: 65 })
  assert.deepEqual(await totalDe(comCd, recorte.lojaIds), await totalDe(aLojaVirouCd, antes.lojaIds))
})

test('os ids do recorte, de onde sai o total, contam o CD', async () => {
  const { lojaIds } = await recorteDoGrupo(quem(comCd))
  assert.deepEqual([...lojaIds].sort(), [comCd.lojaId, comCd.cdId!].sort())
})

test('pedir o CD na URL escolhe o CD e leva o nome dele, como sempre levou o da loja', async () => {
  const { lojaAtual, nomeLoja } = await recorteDoGrupo(quem(comCd), comCd.cdId)
  assert.equal(lojaAtual, comCd.cdId)
  assert.match(nomeLoja ?? '', /^CD CD631Q/)
})

test('grupo sem CD: o seletor e os ids são os mesmos de antes, com as duas lojas (C19)', async () => {
  const { lojas, lojaIds } = await recorteDoGrupo(quem(aLojaVirouCd))
  assert.deepEqual(lojas.map(l => l.id).sort(), [aLojaVirouCd.lojaId, lojaAntiga].sort())
  assert.deepEqual([...lojaIds].sort(), [aLojaVirouCd.lojaId, lojaAntiga].sort())
})
