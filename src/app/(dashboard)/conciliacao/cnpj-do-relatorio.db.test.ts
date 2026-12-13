// Teste de banco: num grupo com 2 CNPJs, a linha da conciliação de cartão só recebe e só lista venda das lojas
// do CNPJ dela. Roda as actions de verdade contra o Postgres descartável; só a sessão, o cookie do grupo ativo e
// o cache do Next são simulados.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearDoisCnpjs, semearUsuario, semearVenda } from '@/test/semear-conta'
import { sessaoDe, type Sessao } from '@/test/sessao'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let actions: typeof import('@/app/(dashboard)/conciliacao/actions')
let usuario: Sessao

const authMock = mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => usuario } })
const cacheMock = mock.module('next/cache', { namedExports: { revalidatePath: () => {} } })
const headersMock = mock.module('next/headers', { namedExports: { cookies: async () => ({ get: () => undefined }) } })

before(async () => {
  ;({ db } = await import('@/lib/db'))
  actions = await import('@/app/(dashboard)/conciliacao/actions')
})
after(async () => {
  authMock.restore(); cacheMock.restore(); headersMock.restore()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (q: ReturnType<typeof sql>) => ((await db.execute(q)) as unknown as { rows: any[] }).rows

// Grupo com 2 CNPJs: a loja A (da base, CNPJ A) e a loja B (CNPJ B). O usuário é do aux_adm da loja A.
async function grupoComDoisCnpjs() {
  const c = await semearDoisCnpjs(db, { prefixo: 'CNPJRELAT', nome: randomUUID() })
  const usuarioId = await semearUsuario(db, c, { papel: 'aux_adm' })
  return { ...c, usuarioId }
}
type Grupo = Awaited<ReturnType<typeof grupoComDoisCnpjs>>

const entrarComo = (c: Grupo) => { usuario = sessaoDe(c, 'aux_adm', c.usuarioId) }

// Venda de moto na loja, com o CNPJ de entrada da loja (com 2 CNPJs o banco exige o da moto) e um nome único,
// para a busca manual achar só esta.
async function vendaNaLoja(c: { usuarioId: string }, lojaId: string, valor: number, nome: string) {
  const [loja] = await linhas(sql`select cnpj_grupo_id from lojas where id = ${lojaId}`)
  const id = await semearVenda(db, lojaId, c.usuarioId, loja.cnpj_grupo_id)
  await linhas(sql`update vendas set cliente_nome = ${nome}, valor = ${valor},
    pagamentos = ${JSON.stringify([{ tipo: 'cartao_credito', valor, parcelas: 1 }])}::jsonb where id = ${id}`)
  return id as string
}

// Linha de cartão pendente no CNPJ dado (o id do CNPJ entra explícito, como o relatório da maquininha faz).
async function linhaNoCnpj(c: { grupoId: string }, cnpjGrupoId: string, valor: number, nsu: string) {
  const [l] = await linhas(sql`insert into conciliacoes_cartao (grupo_id, cnpj_grupo_id, operadora, data_transacao, nsu, valor_bruto, tipo)
    values (${c.grupoId}, ${cnpjGrupoId}, 'stone', '2026-11-05', ${nsu}, ${valor}, 'credito') returning id`)
  return l.id as string
}

const estadoDaLinha = async (id: string) =>
  (await linhas(sql`select conciliado, venda_id from conciliacoes_cartao where id = ${id}`))[0]

test('CN-25: linha de A vincula venda da loja A (mesmo CNPJ) e a grava', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUA${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 150.1, nsu)
  const vendaA = await vendaNaLoja(c, c.lojaId, 150.1, `ClienteA ${nsu}`)

  const r = await actions.vincularVendaAction(linhaA, { tipo: 'moto', id: vendaA })

  assert.equal(r.ok, true)
  assert.deepEqual(await estadoDaLinha(linhaA), { conciliado: true, venda_id: vendaA })
})

test('CN-22: linha de A não vincula venda da loja B do mesmo grupo; a linha segue sem vínculo', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUB${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 160.2, nsu)
  const vendaB = await vendaNaLoja(c, c.lojaBId, 160.2, `ClienteB ${nsu}`)

  const r = await actions.vincularVendaAction(linhaA, { tipo: 'moto', id: vendaB })

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Venda não encontrada')
  assert.deepEqual(await estadoDaLinha(linhaA), { conciliado: false, venda_id: null })
})

// Conta B, de outro grupo e de outra Conta, com a sua loja, a sua linha e a sua venda.
async function contaDeOutraRede() {
  const contaB = await semearContaBase(db, { prefixo: 'CNPJRELAT', nome: randomUUID(), cnpj: cnpjDeTeste() })
  const usuarioId = await semearUsuario(db, contaB, { papel: 'aux_adm' })
  const cnpjId = await cnpjIdDoGrupo(db, contaB.grupoId)
  return { ...contaB, usuarioId, cnpjId }
}

test('CN-21: conta B não vincula venda da conta A a uma linha da própria conta', async () => {
  const a = await grupoComDoisCnpjs()
  const b = await contaDeOutraRede()
  const nsu = `NSUC${randomUUID().slice(0, 8)}`
  const linhaB = await linhaNoCnpj(b, b.cnpjId, 170.3, nsu)
  const vendaA = await vendaNaLoja(a, a.lojaId, 170.3, `ClienteAB ${nsu}`)
  usuario = sessaoDe(b, 'aux_adm', b.usuarioId)

  const r = await actions.vincularVendaAction(linhaB, { tipo: 'moto', id: vendaA })

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Venda não encontrada')
  assert.deepEqual(await estadoDaLinha(linhaB), { conciliado: false, venda_id: null })
})

test('CN-20: conta B não vincula nem lista candidatos de uma linha da conta A', async () => {
  const a = await grupoComDoisCnpjs()
  const b = await contaDeOutraRede()
  const nsu = `NSUD${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(a, a.cnpjAId, 180.4, nsu)
  const vendaDeB = await vendaNaLoja(b, b.lojaId, 180.4, `ClienteD ${nsu}`)
  usuario = sessaoDe(b, 'aux_adm', b.usuarioId)

  const r = await actions.vincularVendaAction(linhaA, { tipo: 'moto', id: vendaDeB })

  assert.equal(r.ok, false)
  assert.equal(r.erro, 'Conciliação não encontrada')
  assert.deepEqual(await actions.buscarVendasParaVincular(linhaA), [])
})

test('CN-23: candidatos da linha de A não trazem venda da loja B de mesmo valor', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUE${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 190.5, nsu)
  const vendaA = await vendaNaLoja(c, c.lojaId, 190.5, `ClienteE ${nsu}`)
  await vendaNaLoja(c, c.lojaBId, 190.5, `ClienteF ${nsu}`)

  const candidatos = (await actions.buscarVendasParaVincular(linhaA)).map(v => v.id)

  assert.deepEqual(candidatos, [vendaA])
})

test('CN-24: busca manual com a linha de A não traz venda da loja B; sem a linha, a mesma busca traz', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUG${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 200.6, nsu)
  const nomeB = `BuscaB ${nsu}`
  const vendaB = await vendaNaLoja(c, c.lojaBId, 200.6, nomeB)

  assert.deepEqual((await actions.buscarVendaManual(nomeB, linhaA)).map(v => v.id), [])
  assert.deepEqual((await actions.buscarVendaManual(nomeB)).map(v => v.id), [vendaB])
})

test('B10: listas de linhas pendentes com venda da loja A não trazem linha do CNPJ B; sem venda, trazem as duas', async () => {
  const c = await grupoComDoisCnpjs()
  entrarComo(c)
  const nsu = `NSUH${randomUUID().slice(0, 8)}`
  const linhaA = await linhaNoCnpj(c, c.cnpjAId, 210.7, `${nsu}A`)
  const linhaB = await linhaNoCnpj(c, c.cnpjBId, 210.7, `${nsu}B`)
  const vendaA = await vendaNaLoja(c, c.lojaId, 210.7, `ClienteH ${nsu}`)

  assert.deepEqual((await actions.buscarConciliacoesPorValor(210.7, 'cartao', { tipo: 'moto', id: vendaA })).map(l => l.id), [linhaA])
  assert.deepEqual((await actions.buscarConciliacoesLivres(`${nsu}B`, 'cartao', { tipo: 'moto', id: vendaA })).map(l => l.id), [])
  assert.deepEqual((await actions.buscarConciliacoesPorValor(210.7)).map(l => l.id).sort(), [linhaA, linhaB].sort())
  assert.deepEqual((await actions.buscarConciliacoesLivres(`${nsu}B`)).map(l => l.id), [linhaB])
})
