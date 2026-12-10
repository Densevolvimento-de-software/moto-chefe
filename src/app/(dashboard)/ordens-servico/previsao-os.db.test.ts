// Teste de banco (#684): a previsão de entrega da OS pelas Server Actions de verdade (criar, editar e virar
// agendamento em OS). 14:00 digitado em Brasília tem de gravar 17:00Z. Só a sessão (getUsuarioLogado) e o
// revalidatePath são simulados.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, cnpjDeTeste, idDoInsert, semearContaBase, semearUsuario, type Base } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url
// A Vercel roda em UTC, onde o bug aparece. Com o processo em UTC, o teste reproduz o bug em qualquer máquina.
process.env.TZ = 'UTC'

type Db = typeof import('@/lib/db')
let db: Db['db']
let execRows: Db['execRows']
let osActions: typeof import('./actions')
let agendaActions: typeof import('../agenda/actions')
let usuario: Sessao

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })

const PREFIXO = 'PREV684'
let base: Base
let adminId: string

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  osActions = await import('./actions')
  agendaActions = await import('../agenda/actions')
  base = await semearContaBase(db, { prefixo: PREFIXO, nome: 'A', cnpj: cnpjDeTeste() })
  adminId = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: 'aux' })
  usuario = sessaoDe(base, 'aux_adm', adminId)
})
after(async () => {
  authMock.restore(); cacheMock.restore()
  // agendamentos.os_id e ordens_servico.agendamento_id se apontam: solta o lado do agendamento antes de apagar.
  await db.execute(sql`update agendamentos set os_id = null where loja_id = ${base.lojaId}`)
  await db.execute(sql`delete from os_itens where os_id in (select id from ordens_servico where loja_id = ${base.lojaId})`)
  await db.execute(sql`delete from ordens_servico where loja_id = ${base.lojaId}`)
  await db.execute(sql`delete from agendamentos where loja_id = ${base.lojaId}`)
  await apagarContasSemeadas(db, { contaIds: [base.contaId], prefixo: PREFIXO })
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

/** Previsão gravada, lida em UTC, como "AAAA-MM-DDTHH:mm". */
const previsaoDaOS = async (osId: string): Promise<string | null> => (await execRows(sql`
  select to_char(data_previsao at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as previsao
  from ordens_servico where id = ${osId}`))[0].previsao

test('criar OS: 14:00 digitado em Brasília grava 17:00Z', async () => {
  const descricao = `${PREFIXO} criar ${randomUUID()}`
  const r = await osActions.abrirOSAction({ lojaId: base.lojaId, descricao, dataPrevisao: '2026-12-10T14:00' })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  const [os] = await execRows(sql`select id from ordens_servico where descricao = ${descricao}`)
  assert.equal(await previsaoDaOS(os.id), '2026-12-10T17:00')
})

test('editar OS: 14:00 digitado grava 17:00Z, e apagar a previsão grava NULL', async () => {
  const osId = await idDoInsert(db, sql`insert into ordens_servico (loja_id, aberta_por, descricao)
    values (${base.lojaId}, ${adminId}, ${`${PREFIXO} editar ${randomUUID()}`}) returning id`)
  const editar = await osActions.atualizarOSAction(osId, { dataPrevisao: '2026-12-10T14:00' })
  assert.equal(editar.ok, true, editar.ok ? '' : editar.erro)
  assert.equal(await previsaoDaOS(osId), '2026-12-10T17:00')
  const limpar = await osActions.atualizarOSAction(osId, { dataPrevisao: null })
  assert.equal(limpar.ok, true, limpar.ok ? '' : limpar.erro)
  assert.equal(await previsaoDaOS(osId), null)
})

test('virar OS pela agenda: 14:00 digitado grava 17:00Z', async () => {
  const agendamentoId = await idDoInsert(db, sql`insert into agendamentos (loja_id, cliente_nome, cliente_fone, tipo_servico, data_hora_inicio)
    values (${base.lojaId}, 'Cliente previsão', '31999990000', 'Revisão geral', '2026-12-09T12:00:00Z') returning id`)
  const r = await agendaActions.agendamentoVirarOSAction(agendamentoId, { dataPrevisao: '2026-12-10T14:00' })
  assert.equal(r.ok, true, r.ok ? '' : r.erro)
  const [os] = await execRows(sql`select id from ordens_servico where agendamento_id = ${agendamentoId}`)
  assert.equal(await previsaoDaOS(os.id), '2026-12-10T17:00')
})
