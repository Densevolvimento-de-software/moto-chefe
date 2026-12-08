// O painel do mecânico sem o faturamento da loja (Liberação gradual dashboard_mecanico_sem_faturamento, ADR-0022).
// Prova a decisão que a página usa, com o papel real de cada pessoa e a liberação gravada no banco. Fronteira mockada:
// o cookie do grupo ativo (next/headers). Grava só por semear-liberacao, com a trava da chave.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apagarContasSemeadas, semearContaBase, type Base } from '@/test/semear-conta'
import { desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO as CHAVE, type EstadoLiberacao } from '@/lib/liberacao-gradual-lista'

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
let ocultaFaturamentoDoMecanico: typeof import('./oculta-faturamento').ocultaFaturamentoDoMecanico
let soltarTrava: () => Promise<void>

const PREFIXO = 'DASHMECFAT'
let contaA: Base
let contaB: Base

const quem = (b: Base, papel: string) => ({ ...sessaoDe(b, papel, randomUUID()), email: `${papel}@teste.invalid` })
const gravar = (estado: EstadoLiberacao, escolhidos: string[] = []) => ligarLiberacao(db, CHAVE, estado, escolhidos)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  ;({ ocultaFaturamentoDoMecanico } = await import('./oculta-faturamento'))
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000481' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000482' }))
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

const PAPEIS_DO_PAINEL = ['admin_geral', 'admin_socio', 'aux_adm', 'vendedor']

test('liberação desligada: o mecânico de qualquer Conta vê o faturamento', async () => {
  assert.equal(await ocultaFaturamentoDoMecanico(quem(contaA, 'mecanico')), false)
  assert.equal(await ocultaFaturamentoDoMecanico(quem(contaB, 'mecanico')), false)
})

test('ligada para o grupo A: o mecânico da A não vê o faturamento; o da B continua vendo', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  assert.equal(await ocultaFaturamentoDoMecanico(quem(contaA, 'mecanico')), true)
  assert.equal(await ocultaFaturamentoDoMecanico(quem(contaB, 'mecanico')), false)
})

test('ligada para o grupo A: quem não é mecânico na A continua vendo o faturamento', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  for (const papel of PAPEIS_DO_PAINEL) assert.equal(await ocultaFaturamentoDoMecanico(quem(contaA, papel)), false, papel)
})

test('liberada para todos: o mecânico de qualquer Conta deixa de ver o faturamento', async () => {
  await gravar('todos')
  assert.equal(await ocultaFaturamentoDoMecanico(quem(contaA, 'mecanico')), true)
  assert.equal(await ocultaFaturamentoDoMecanico(quem(contaB, 'mecanico')), true)
})
