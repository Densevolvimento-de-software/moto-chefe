// O botão "Orçamento de peças" (#423) segue a Liberação gradual `orcamento_pecas`, grupo a grupo, e o papel de quem vende
// peça. Fronteira mockada: o cookie do grupo ativo (next/headers). Grava só por semear-liberacao, com a trava da chave.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apagarContasSemeadas, semearContaBase, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import type { EstadoLiberacao } from '@/lib/liberacao-gradual-lista'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let cookieGrupo: string | undefined
const mocks = [
  mock.module('next/headers', { namedExports: {
    cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
  } }),
]

type Db = typeof import('@/lib/db')
let db: Db['db']
let orcamentoVisivel: typeof import('./orcamento-visivel').orcamentoVisivel
let soltarTrava: () => Promise<void>

const CHAVE = 'orcamento_pecas'
const PREFIXO = 'ORCPECAS423'
let contaA: Base
let contaB: Base

const quem = (b: Base, papel: string) => ({ ...sessaoDe(b, papel, randomUUID()), email: `${papel}@teste.invalid` })
const gravar = (estado: EstadoLiberacao, escolhidos: string[] = []) => ligarLiberacao(db, CHAVE, estado, escolhidos)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  ;({ orcamentoVisivel } = await import('./orcamento-visivel'))
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000423' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000424' }))
})

beforeEach(async () => {
  await desligarLiberacao(db, CHAVE)
  cookieGrupo = undefined
})

after(async () => {
  await desligarLiberacao(db, CHAVE)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds: [contaA.contaId, contaB.contaId], prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
  await soltarTrava()
})

const PAPEIS_QUE_VENDEM = ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor']

test('liberação desligada: ninguém vê o botão, nem quem vende peça', async () => {
  for (const papel of PAPEIS_QUE_VENDEM) assert.equal(await orcamentoVisivel(quem(contaA, papel)), false, papel)
})

test('ligada para o grupo A: quem vende peça na A vê; o mecânico da A não', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  cookieGrupo = contaA.grupoId
  for (const papel of PAPEIS_QUE_VENDEM) assert.equal(await orcamentoVisivel(quem(contaA, papel)), true, papel)
  assert.equal(await orcamentoVisivel(quem(contaA, 'mecanico')), false)
})

test('grupo B não ligado: a Conta B não vê; o admin_geral troca de grupo e a resposta troca', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  assert.equal(await orcamentoVisivel(quem(contaB, 'aux_adm')), false)
  const geral = quem(contaA, 'admin_geral')
  cookieGrupo = contaA.grupoId
  assert.equal(await orcamentoVisivel(geral), true)
  cookieGrupo = contaB.grupoId
  assert.equal(await orcamentoVisivel(geral), false)
})

test('liberada para todos: vendedor de qualquer Conta vê, mecânico continua sem ver', async () => {
  await gravar('todos')
  assert.equal(await orcamentoVisivel(quem(contaB, 'vendedor')), true)
  assert.equal(await orcamentoVisivel(quem(contaB, 'mecanico')), false)
})
