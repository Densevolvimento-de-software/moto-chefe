// Teste de banco das Server Actions de moto (#474): moto de outro grupo visível do sócio é só "Ver moto".
// A moto do grupo ativo é o controle: a action segue e grava. Na moto do outro grupo, cada action recusa com
// a frase da tela e o banco fica como estava. Fronteira de fora mockada: sessão, next/cache e next/headers.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas } from '@/test/semear-conta'
import { semearContaComMotos } from '@/test/semear-motos'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'AC474'
const FORA = 'Moto de outro grupo: só dá para ver os dados'

let sessao: Record<string, unknown> = {}
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/cache', { namedExports: { revalidatePath: () => {} } }),
  mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } }),
]

let db: typeof import('@/lib/db')['db']
let listarLojaIdsDoGrupoAtivo: typeof import('@/lib/grupo')['listarLojaIdsDoGrupoAtivo']
let alterarStatusAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['alterarStatusAction']
let editarMotoAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['editarMotoAction']
let alterarDisponibilidadeAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['alterarDisponibilidadeAction']
let marcarChegadaAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['marcarChegadaAction']
let corrigirPrecoCompraAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['corrigirPrecoCompraAction']
let resolverGarantiaSemRegistroAction: typeof import('@/app/(dashboard)/estoque/[id]/actions')['resolverGarantiaSemRegistroAction']

let a: Awaited<ReturnType<typeof semearContaComMotos>>
let ativa: string, outroStatus: string, outroEditar: string, outroDisp: string, outroChegada: string, outroPreco: string, outroGarantia: string

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows
const estado = async (id: string) => (await linhas(sql`select status, disponibilidade, cor, preco_compra from motos where id = ${id}`))[0]
const ajustar = (id: string, status: string, disp: string | null) =>
  db.execute(sql`update motos set status = ${status}, disponibilidade = ${disp} where id = ${id}`)

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ listarLojaIdsDoGrupoAtivo } = await import('@/lib/grupo'))
  ;({ alterarStatusAction, editarMotoAction, alterarDisponibilidadeAction, marcarChegadaAction, corrigirPrecoCompraAction, resolverGarantiaSemRegistroAction }
    = await import('@/app/(dashboard)/estoque/[id]/actions'))

  a = await semearContaComMotos(db, P, 'AC', '47400000000505', '47400000000606')
  sessao = { ...a.socio, nome: 'Sócio' }
  ativa = await a.novaMoto('ATV', a.base.lojaId)
  outroStatus = await a.novaMoto('OST', a.outro.lojaId)
  outroEditar = await a.novaMoto('OED', a.outro.lojaId)
  outroDisp = await a.novaMoto('ODI', a.outro.lojaId)
  outroChegada = await a.novaMoto('OCH', a.outro.lojaId)
  outroPreco = await a.novaMoto('OPR', a.outro.lojaId)
  outroGarantia = await a.novaMoto('OGA', a.outro.lojaId)
})

after(async () => {
  // As actions gravam histórico da moto e log da correção de preço: saem antes da moto e do grupo (FK).
  await db.execute(sql`delete from historico_estoque where moto_id in (select id from motos where chassi like ${P + '%'})`)
  await db.execute(sql`delete from motos where chassi like ${P + '%'}`)
  await db.execute(sql`delete from log_acoes where conta_id = ${a.base.contaId}`)
  await apagarContasSemeadas(db, { contaIds: [a.base.contaId], prefixo: P })
  mocks.forEach(m => m.restore())
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('pré-condição: o grupo ativo do sócio é o da loja base; a loja do outro grupo fica de fora', async () => {
  const ids = await listarLojaIdsDoGrupoAtivo(sessao as Parameters<typeof listarLojaIdsDoGrupoAtivo>[0])
  assert.ok(ids.includes(a.base.lojaId), 'a loja base está no grupo ativo')
  assert.ok(!ids.includes(a.outro.lojaId), 'a loja do outro grupo não está no grupo ativo')
})

test('controle: moto do grupo ativo, o sócio muda o status e a action grava', async () => {
  await ajustar(ativa, 'montada', 'disponivel')
  await alterarStatusAction(ativa, 'caixa')
  assert.equal((await estado(ativa)).status, 'caixa')
})

test('moto de outro grupo visível: mudar o status é recusado e a moto fica como estava', async () => {
  await ajustar(outroStatus, 'montada', 'disponivel')
  await assert.rejects(alterarStatusAction(outroStatus, 'caixa'), { message: FORA })
  assert.equal((await estado(outroStatus)).status, 'montada')
})

test('moto de outro grupo visível: editar a cor é recusado e a cor não muda', async () => {
  const antes = (await estado(outroEditar)).cor
  await assert.rejects(editarMotoAction(outroEditar, { cor: 'Azul marinho' }), { message: FORA })
  assert.equal((await estado(outroEditar)).cor, antes)
})

test('moto de outro grupo visível: mudar a disponibilidade é recusado e a disponibilidade fica como estava', async () => {
  await ajustar(outroDisp, 'montada', 'disponivel')
  await assert.rejects(alterarDisponibilidadeAction(outroDisp, 'reservada'), { message: FORA })
  assert.equal((await estado(outroDisp)).disponibilidade, 'disponivel')
})

test('moto de outro grupo visível: marcar a chegada é recusado (ok: false) e a moto segue em transporte', async () => {
  await ajustar(outroChegada, 'em_transporte', null)
  assert.deepEqual(await marcarChegadaAction(outroChegada), { ok: false, erro: FORA })
  assert.equal((await estado(outroChegada)).status, 'em_transporte')
})

test('moto de outro grupo visível: corrigir o preço de compra é recusado (ok: false) e o preço não muda', async () => {
  await ajustar(outroPreco, 'montada', 'disponivel')
  assert.deepEqual(await corrigirPrecoCompraAction(outroPreco, '1234.56'), { ok: false, erro: FORA })
  assert.equal((await estado(outroPreco)).preco_compra, null)
})

test('moto de outro grupo visível em garantia: resolver a garantia sem registro é recusado (ok: false) e a moto segue em garantia', async () => {
  await ajustar(outroGarantia, 'em_garantia', null)
  assert.deepEqual(await resolverGarantiaSemRegistroAction(outroGarantia), { ok: false, erro: FORA })
  assert.equal((await estado(outroGarantia)).status, 'em_garantia')
})
