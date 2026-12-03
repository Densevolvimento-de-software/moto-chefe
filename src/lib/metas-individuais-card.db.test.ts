// Teste de banco do card da meta do vendedor (#444): a casca lê a meta do próprio vendedor no grupo ativo e
// responde null quando não há card. Cenários B1 a B8 e B10 do plano. Conta A x Conta B no mesmo banco.
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Casca = typeof import('@/lib/metas-individuais-card')
let db: typeof import('@/lib/db')['db']
let casca: Casca

before(async () => {
  ;({ db } = await import('@/lib/db'))
  casca = await import('@/lib/metas-individuais-card')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
const DEZ15 = { ano: 2026, mes: 12, dia: 15 }

async function semearGrupo(prefixo: string): Promise<Base> {
  return semearContaBase(db, { prefixo, nome: sufixo(), cnpj: cnpj() })
}

async function semearPessoas(base: Base) {
  const autor = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: `autor-${sufixo()}`, comConta: true })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', rotulo: `vend-${sufixo()}`, comConta: true })
  return { autor, vendedor }
}

async function ligarOpcao(grupoId: string, ligada: boolean) {
  await db.execute(sql`update grupos set metas_individuais_ligadas = ${ligada} where id = ${grupoId}`)
}

async function gravarMeta(grupoId: string, usuarioId: string, autorId: string, ano: number, mes: number, valor: number) {
  await db.execute(sql`insert into metas_individuais (grupo_id, usuario_id, ano, mes, valor_meta, atualizado_por)
    values (${grupoId}, ${usuarioId}, ${ano}, ${mes}, ${valor}, ${autorId})`)
}

async function contarMetas(usuarioId: string): Promise<number> {
  const r = await db.execute(sql`select count(*)::int as n from metas_individuais where usuario_id = ${usuarioId}`) as unknown as { rows: { n: number }[] }
  return r.rows[0].n
}

test('B1: vendedor com meta e opção ligada recebe o card, com o já vendido em valor cheio mesmo com a venda conciliada', async () => {
  const base = await semearGrupo('CB1')
  await ligarOpcao(base.grupoId, true)
  const { autor, vendedor } = await semearPessoas(base)
  await gravarMeta(base.grupoId, vendedor, autor, 2026, 12, 15000)
  const modeloId = await semearModelo(db, `CB1 ${sufixo()}`)
  const venda = await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedor, modeloId, em: '2026-12-10 12:00:00-03' }, [], { valor: 10000 })
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, valor_liquido, tipo, venda_id, conciliado)
    values (${base.grupoId}, 'cielo', '2026-12-10', ${randomUUID()}, 10000, 9700, 'credito', ${venda}, true)`)
  const c = await casca.cardDoVendedorNoMes(base.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c?.meta, 15000)
  assert.equal(c?.vendido, 10000)
  assert.equal(c?.faltam, 5000)
})

test('B2: venda sem conciliação conta pelo valor cheio no já vendido', async () => {
  const base = await semearGrupo('CB2')
  await ligarOpcao(base.grupoId, true)
  const { autor, vendedor } = await semearPessoas(base)
  await gravarMeta(base.grupoId, vendedor, autor, 2026, 12, 15000)
  const modeloId = await semearModelo(db, `CB2 ${sufixo()}`)
  await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedor, modeloId, em: '2026-12-10 12:00:00-03' }, [], { valor: 10000 })
  const c = await casca.cardDoVendedorNoMes(base.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c?.vendido, 10000)
})

test('B3: com a opção desligada não há card, mesmo com meta cadastrada', async () => {
  const base = await semearGrupo('CB3')
  await ligarOpcao(base.grupoId, false)
  const { autor, vendedor } = await semearPessoas(base)
  await gravarMeta(base.grupoId, vendedor, autor, 2026, 12, 15000)
  const c = await casca.cardDoVendedorNoMes(base.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c, null)
})

test('B4: vendedor sem meta no mês não tem card', async () => {
  const base = await semearGrupo('CB4')
  await ligarOpcao(base.grupoId, true)
  const { vendedor } = await semearPessoas(base)
  const c = await casca.cardDoVendedorNoMes(base.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c, null)
})

test('B5: meta de outro mês não aparece no card do mês corrente', async () => {
  const base = await semearGrupo('CB5')
  await ligarOpcao(base.grupoId, true)
  const { autor, vendedor } = await semearPessoas(base)
  await gravarMeta(base.grupoId, vendedor, autor, 2026, 11, 15000)
  const c = await casca.cardDoVendedorNoMes(base.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c, null)
})

test('B6: quem não é vendedor (admin_socio sem papel vendedor) não recebe card, mesmo com meta gravada', async () => {
  const base = await semearGrupo('CB6')
  await ligarOpcao(base.grupoId, true)
  const { autor } = await semearPessoas(base)
  const gestor = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: `gestor-${sufixo()}`, comConta: true })
  await gravarMeta(base.grupoId, gestor, autor, 2026, 12, 15000)
  const c = await casca.cardDoVendedorNoMes(base.grupoId, gestor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c, null)
})

test('B7: aux_adm que também vende (papel extra vendedor) recebe o card', async () => {
  const base = await semearGrupo('CB7')
  await ligarOpcao(base.grupoId, true)
  const { autor } = await semearPessoas(base)
  const auxVende = await semearUsuario(db, base, { papel: 'aux_adm', rotulo: `aux-${sufixo()}`, comConta: true })
  await db.execute(sql`update usuarios set papeis_extras = array['vendedor'] where id = ${auxVende}`)
  await gravarMeta(base.grupoId, auxVende, autor, 2026, 12, 15000)
  const c = await casca.cardDoVendedorNoMes(base.grupoId, auxVende, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c?.meta, 15000)
})

test('B8: vendedor de outra Conta, com o id de um vendedor da Conta A, não recebe card nem revela a meta', async () => {
  const baseA = await semearGrupo('CB8A')
  await ligarOpcao(baseA.grupoId, true)
  const { autor, vendedor } = await semearPessoas(baseA)
  await gravarMeta(baseA.grupoId, vendedor, autor, 2026, 12, 15000)
  const baseB = await semearGrupo('CB8B')
  await ligarOpcao(baseB.grupoId, true)
  const c = await casca.cardDoVendedorNoMes(baseB.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c, null)
})

test('B11: venda do vendedor numa loja de outra Conta não entra no já vendido do card', async () => {
  const baseA = await semearGrupo('CB11A')
  await ligarOpcao(baseA.grupoId, true)
  const { autor, vendedor } = await semearPessoas(baseA)
  await gravarMeta(baseA.grupoId, vendedor, autor, 2026, 12, 15000)
  const baseB = await semearGrupo('CB11B')
  const modeloId = await semearModelo(db, `CB11 ${sufixo()}`)
  await semearVendaMoto(db, { lojaId: baseB.lojaId, usuarioId: vendedor, modeloId, em: '2026-12-10 12:00:00-03' }, [], { valor: 10000 })
  const c = await casca.cardDoVendedorNoMes(baseA.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(c?.vendido, 0)
})

test('B10: a leitura do card não grava nem apaga meta', async () => {
  const base = await semearGrupo('CB10')
  await ligarOpcao(base.grupoId, true)
  const { autor, vendedor } = await semearPessoas(base)
  await gravarMeta(base.grupoId, vendedor, autor, 2026, 12, 15000)
  const antes = await contarMetas(vendedor)
  await casca.cardDoVendedorNoMes(base.grupoId, vendedor, DEZ15.ano, DEZ15.mes, DEZ15.dia)
  assert.equal(await contarMetas(vendedor), antes)
})
