// Teste de banco: a casca das metas individuais (#442). Grava, apaga e lista a meta do mês de um grupo. Cada grupo
// guarda a sua linha: gravar num grupo não toca a de outro, nem quando é a mesma pessoa e a outra Conta.
// Sem transação desfeita: a casca lê e grava pelo `db`, então cada teste usa nomes e linhas que semeou.
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearModelo, semearUsuario, type Base } from '@/test/semear-conta'
import { semearVendaMoto } from '@/test/semear-alvos-conciliacao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

type Casca = typeof import('@/lib/metas-individuais-banco')
let db: typeof import('@/lib/db')['db']
let casca: Casca

before(async () => {
  ;({ db } = await import('@/lib/db'))
  casca = await import('@/lib/metas-individuais-banco')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

const sufixo = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

async function semearGrupo(prefixo: string): Promise<Base> {
  return semearContaBase(db, { prefixo, nome: sufixo(), cnpj: cnpj() })
}

async function semearPessoas(base: Base) {
  const autor = await semearUsuario(db, base, { papel: 'admin_socio', rotulo: `autor-${sufixo()}`, comConta: true })
  const vendedor = await semearUsuario(db, base, { papel: 'vendedor', rotulo: `vend-${sufixo()}`, comConta: true })
  return { autor, vendedor }
}

const valorDoVendedor = async (grupoId: string, usuarioId: string, ano: number, mes: number) => {
  const linhas = await casca.linhasDoMesDoGrupo(grupoId, ano, mes)
  return linhas.find(l => l.usuarioId === usuarioId)
}

test('gravar cria a meta do mês; a lista do grupo mostra a meta e o já vendido pelo valor cheio', async () => {
  const base = await semearGrupo('MBA1')
  const { autor, vendedor } = await semearPessoas(base)
  const modeloId = await semearModelo(db, `MBA1 ${sufixo()}`)
  const venda = await semearVendaMoto(db, { lojaId: base.lojaId, usuarioId: vendedor, modeloId, em: '2026-12-10 12:00:00-03' }, [], { valor: 10000 })
  await db.execute(sql`insert into conciliacoes_cartao (grupo_id, operadora, data_transacao, nsu, valor_bruto, valor_liquido, tipo, venda_id, conciliado)
    values (${base.grupoId}, 'cielo', '2026-12-10', ${randomUUID()}, 10000, 9700, 'credito', ${venda}, true)`)
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 15000 })
  const linha = await valorDoVendedor(base.grupoId, vendedor, 2026, 12)
  assert.equal(linha?.meta, 15000)
  assert.equal(linha?.vendido, 10000)
  const [gravada] = (await db.execute(sql`select atualizado_por as autor from metas_individuais where usuario_id = ${vendedor}`) as unknown as { rows: { autor: string }[] }).rows
  assert.equal(gravada.autor, autor)
})

test('gravar de novo troca o valor e não cria segunda linha do mês', async () => {
  const base = await semearGrupo('MBA2')
  const { autor, vendedor } = await semearPessoas(base)
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 15000 })
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 16000 })
  assert.equal((await valorDoVendedor(base.grupoId, vendedor, 2026, 12))?.meta, 16000)
  const [contagem] = (await db.execute(sql`select count(*)::int as n from metas_individuais where usuario_id = ${vendedor}`) as unknown as { rows: { n: number }[] }).rows
  assert.equal(contagem.n, 1)
})

test('valor nulo apaga só a meta do mês pedido; a do mês anterior do mesmo vendedor fica', async () => {
  const base = await semearGrupo('MBA3')
  const { autor, vendedor } = await semearPessoas(base)
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 11, valor: 9000 })
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 15000 })
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: null })
  assert.equal((await valorDoVendedor(base.grupoId, vendedor, 2026, 12))?.meta, null)
  assert.equal((await valorDoVendedor(base.grupoId, vendedor, 2026, 11))?.meta, 9000)
})

test('apagar a meta de um vendedor não apaga a dos outros vendedores do mesmo mês', async () => {
  const base = await semearGrupo('MBA7')
  const { autor, vendedor } = await semearPessoas(base)
  const outro = await semearUsuario(db, base, { papel: 'vendedor', rotulo: `vend2-${sufixo()}`, comConta: true })
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 15000 })
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: outro, ano: 2026, mes: 12, valor: 9000 })
  await casca.gravarMetaIndividual(base.grupoId, autor, { usuarioId: vendedor, ano: 2026, mes: 12, valor: null })
  assert.equal((await valorDoVendedor(base.grupoId, vendedor, 2026, 12))?.meta, null)
  assert.equal((await valorDoVendedor(base.grupoId, outro, 2026, 12))?.meta, 9000)
})

test('a lista do grupo tem só vendedores: mecânico e admin do mesmo grupo não aparecem', async () => {
  const base = await semearGrupo('MBA4')
  const { autor, vendedor } = await semearPessoas(base)
  await semearUsuario(db, base, { papel: 'mecanico', rotulo: `mec-${sufixo()}`, comConta: true })
  const linhas = await casca.linhasDoMesDoGrupo(base.grupoId, 2026, 12)
  assert.deepEqual(linhas.map(l => l.usuarioId), [vendedor])
  assert.ok(!linhas.some(l => l.usuarioId === autor))
})

test('mesma pessoa em grupos de Contas diferentes: cada grupo guarda a sua meta e nenhum apaga a do outro', async () => {
  const a = await semearGrupo('MBA5A')
  const b = await semearGrupo('MBA5B')
  const { autor: autorA, vendedor } = await semearPessoas(a)
  const autorB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: `autorb-${sufixo()}`, comConta: true })
  await casca.gravarMetaIndividual(a.grupoId, autorA, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 15000 })
  await casca.gravarMetaIndividual(b.grupoId, autorB, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 20000 })
  await casca.gravarMetaIndividual(b.grupoId, autorB, { usuarioId: vendedor, ano: 2026, mes: 12, valor: null })
  assert.equal((await valorDoVendedor(a.grupoId, vendedor, 2026, 12))?.meta, 15000)
})

test('vendedor que muda de Conta aparece só no grupo novo, com a meta gravada pelo grupo novo', async () => {
  const a = await semearGrupo('MBA6A')
  const b = await semearGrupo('MBA6B')
  const { autor: autorA, vendedor } = await semearPessoas(a)
  const autorB = await semearUsuario(db, b, { papel: 'admin_socio', rotulo: `autorb6-${sufixo()}`, comConta: true })
  await casca.gravarMetaIndividual(a.grupoId, autorA, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 15000 })
  await db.execute(sql`update usuarios set loja_id = ${b.lojaId}, conta_id = ${b.contaId} where id = ${vendedor}`)
  assert.equal(await valorDoVendedor(a.grupoId, vendedor, 2026, 12), undefined)
  await casca.gravarMetaIndividual(b.grupoId, autorB, { usuarioId: vendedor, ano: 2026, mes: 12, valor: 20000 })
  assert.equal((await valorDoVendedor(b.grupoId, vendedor, 2026, 12))?.meta, 20000)
  assert.equal(await valorDoVendedor(a.grupoId, vendedor, 2026, 12), undefined)
})
