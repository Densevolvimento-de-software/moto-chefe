// Teste de banco: o PR2 do #704 (mensalidade por loja) nos caminhos que as uniques por grupo (até a 0257) impedem no schema real:
// duas fichas e duas adesões no mesmo grupo. Roda num schema só deste processo, com cópias das tabelas sem as três uniques por
// grupo, e cada teste numa transação desfeita (como `mensalidade-por-loja-migracao.db.test.ts`: o DDL no schema real seguraria
// lock em tabelas que os outros arquivos do test:db usam). A cópia (`like ... including all`) leva colunas, defaults, checks e
// índices, e não leva gatilhos nem chaves estrangeiras.
// Prova só o que recebe o executor da transação: `criarAdesaoDaLoja`, `registrarPrimeiroAcesso`, o passo das fichas sem loja
// (`fichasSemLojaDoCron`, o mesmo `ligarFichasSemLoja` do 1º acesso) e `ligarFichaALoja` (#704, PR4). O cron (`gerarCobrancas`)
// usa o `db` global e só mostra a mensalidade de duas lojas pagantes do mesmo grupo depois da 0257 (PR6).
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, type Executor, nomeDeTeste, semearAdesao, semearContaBase, semearLoja } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const PREFIXO = 'MPL704B'
const AGORA = new Date('2026-12-15T15:00:00Z')

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db
let criarAdesaoDaLoja: typeof import('@/lib/mensalidade/adesao')['criarAdesaoDaLoja']
let registrarPrimeiroAcesso: typeof import('@/lib/primeiro-acesso')['registrarPrimeiroAcesso']
let fichasSemLojaDoCron: typeof import('@/lib/mensalidade/ficha-sem-loja')['fichasSemLojaDoCron']
let ligarFichaALoja: typeof import('@/lib/mensalidade/ligar-loja')['ligarFichaALoja']

const espelho = `mpl704b_${process.pid}`
const TABELAS = ['contas', 'grupos', 'lojas', 'mensalidades', 'adesoes_mova', 'contratos_adesao', 'mensalidade_config']

// Os nomes das cópias são os que o Postgres dá; se mudarem, o `before` falha alto. Com a unique por grupo no lugar, ela
// responderia sozinha por tudo e estes testes não provariam a por loja.
async function criarEspelho() {
  await db.execute(sql.raw(`drop schema if exists ${espelho} cascade`))
  await db.execute(sql.raw(`create schema ${espelho}`))
  for (const t of TABELAS) await db.execute(sql.raw(`create table ${espelho}.${t} (like public.${t} including all)`))
  await db.execute(sql.raw(`alter table ${espelho}.mensalidades drop constraint mensalidades_grupo_id_competencia_key`))
  await db.execute(sql.raw(`drop index ${espelho}.mensalidades_grupo_id_idx`))
  await db.execute(sql.raw(`drop index ${espelho}.adesoes_mova_grupo_id_idx`))
  // Na cópia o índice único da loja nasce com outro nome; o código da ligação reconhece o do schema real.
  await db.execute(sql.raw(`alter index ${espelho}.adesoes_mova_loja_id_idx rename to adesoes_mova_loja_id_unico`))
  // O gatilho do CNPJ do grupo (0227) não vem na cópia, e sem ele a loja não ganha `cnpj_grupo_id`.
  await db.execute(sql.raw(`alter table ${espelho}.lojas drop constraint lojas_cnpj_por_tipo_check`))
  // A regra da loja única é a função da 0256: a cópia dela, feita da definição que está no banco, lê as lojas do espelho.
  const [{ def }] = await linhas<{ def: string }>(db, sql`select pg_get_functiondef('public.loja_unica_do_grupo(uuid)'::regprocedure) as def`)
  await db.execute(sql.raw(def.replace('public.loja_unica_do_grupo', `${espelho}.loja_unica_do_grupo`)))
}

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ criarAdesaoDaLoja } = await import('@/lib/mensalidade/adesao'))
  ;({ registrarPrimeiroAcesso } = await import('@/lib/primeiro-acesso'))
  ;({ fichasSemLojaDoCron } = await import('@/lib/mensalidade/ficha-sem-loja'))
  ;({ ligarFichaALoja } = await import('@/lib/mensalidade/ligar-loja'))
  await criarEspelho()
})

after(async () => {
  if (db) await db.execute(sql.raw(`drop schema if exists ${espelho} cascade`))
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
// Tudo o que o teste grava se desfaz no fim; erro de asserção passa como veio.
async function noEspelho(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => {
      await tx.execute(sql.raw(`set local search_path = ${espelho}, pg_catalog`))
      await corpo(tx)
      throw new Desfazer()
    })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}

const linhas = async <T>(tx: Executor, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: T[] }).rows
const adesoesDo = (tx: Executor, grupoId: string) => linhas<{ id: string; loja_id: string; valor: string; vencimento: string; tem_link: boolean }>(tx, sql`
  select id, loja_id, valor::text as valor, vencimento::text as vencimento, link_pagamento is not null as tem_link from mensalidades
  where grupo_id = ${grupoId} and tipo = 'adesao' order by valor`)
const primeiroAcessoDe = async (tx: Executor, grupoId: string) =>
  (await linhas<{ primeiro_acesso_em: string | null }>(tx, sql`select primeiro_acesso_em from grupos where id = ${grupoId}`))[0].primeiro_acesso_em

// Grupo com duas lojas, cada uma com a sua ficha (contrato assinado na versão 2): o que a 0257 vai permitir.
async function grupoComDuasFichas(tx: Executor, nome: string, nomeDaSegunda = 'Segunda') {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(tx, g.grupoId, nomeDeTeste(PREFIXO, nome, nomeDaSegunda))
  const fichaA = await semearAdesao(tx, g, { versao: 2, taxa: '399', lojaId: g.lojaId })
  const fichaB = await semearAdesao(tx, g, { versao: 2, taxa: '599', lojaId: segunda })
  return { ...g, segunda, fichaA, fichaB }
}

test('duas fichas no grupo: cada loja ganha a adesão da sua ficha, com a taxa dela, e de novo não duplica', () => noEspelho(async tx => {
  const g = await grupoComDuasFichas(tx, 'Adesoes')
  const a = await criarAdesaoDaLoja(tx, g.lojaId, AGORA)
  const b = await criarAdesaoDaLoja(tx, g.segunda, AGORA)
  assert.ok(a && b && a !== b)
  assert.deepEqual((await adesoesDo(tx, g.grupoId)).map(x => [x.loja_id, x.valor, x.vencimento]),
    [[g.lojaId, '399.00', '2026-12-15'], [g.segunda, '599.00', '2026-12-15']])
  assert.equal(await criarAdesaoDaLoja(tx, g.lojaId, AGORA), null)
  assert.equal((await adesoesDo(tx, g.grupoId)).length, 2)
}))

test('1º acesso com duas fichas: cada loja ganha a sua adesão e a data grava', () => noEspelho(async tx => {
  const g = await grupoComDuasFichas(tx, 'Acesso')
  const { adesaoId } = await registrarPrimeiroAcesso(g.grupoId, AGORA, tx)
  const adesoes = await adesoesDo(tx, g.grupoId)
  assert.deepEqual(adesoes.map(x => [x.loja_id, x.valor]), [[g.lojaId, '399.00'], [g.segunda, '599.00']])
  assert.ok(adesaoId && adesoes.some(x => x.id === adesaoId), 'devolve uma das adesões criadas, para o layout pedir o link')
  assert.equal(new Date((await primeiroAcessoDe(tx, g.grupoId))!).toISOString(), AGORA.toISOString())
}))

test('1º acesso: a adesão de uma loja que o banco recusa não desfaz a data nem a da outra loja, que vem depois dela', () => noEspelho(async tx => {
  // "Alfa" vem antes de "Loja" na ordem por nome: a que falha é a primeira, e a segunda só sai se cada loja tem o seu savepoint.
  const g = await grupoComDuasFichas(tx, 'Falha', 'Alfa')
  await tx.execute(sql.raw(`alter table mensalidades add constraint falha_forcada check (loja_id <> '${g.segunda}')`))
  const log = mock.method(console, 'error', () => {})
  let adesaoId: string | null
  try {
    ;({ adesaoId } = await registrarPrimeiroAcesso(g.grupoId, AGORA, tx))
  } finally {
    log.mock.restore()
  }
  assert.equal(log.mock.callCount(), 1)
  assert.match(String(log.mock.calls[0].arguments[0]), /\[primeiro-acesso\] adesão não criada, fica para o cron/)
  const adesoes = await adesoesDo(tx, g.grupoId)
  assert.deepEqual(adesoes.map(x => x.loja_id), [g.lojaId])
  assert.equal(adesaoId, adesoes[0].id)
  assert.equal(new Date((await primeiroAcessoDe(tx, g.grupoId))!).toISOString(), AGORA.toISOString())
}))

// ─── Ficha sem loja que o grupo não deixa ligar ────────────────────────────────
const nomeDoGrupo = (nome: string) => nomeDeTeste(PREFIXO, nome)
const lojaDaFicha = async (tx: Executor, id: string) => (await linhas<{ loja_id: string | null }>(tx, sql`select loja_id from adesoes_mova where id = ${id}`))[0].loja_id
const comAcesso = (tx: Executor, grupoId: string) => tx.execute(sql`update grupos set primeiro_acesso_em = '2026-11-09T15:00:00Z' where id = ${grupoId}`)

test('a loja única do grupo já tem outra ficha: a 2ª ficha, sem loja, não é ligada (sem 23505), o 1º acesso segue e o cron a mostra como não cobrada', () => noEspelho(async tx => {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'LojaTomada', cnpj: cnpjDeTeste() })
  const dona = await semearAdesao(tx, g, { versao: 2, lojaId: g.lojaId })
  const espera = await semearAdesao(tx, g) // a 2ª ficha do grupo (depois da 0257), à espera de outra loja
  await tx.execute(sql`update adesoes_mova set loja = 'Ficha da espera' where id = ${espera}`)
  const log = mock.method(console, 'error', () => {})
  let adesaoId: string | null
  try {
    ;({ adesaoId } = await registrarPrimeiroAcesso(g.grupoId, AGORA, tx))
  } finally {
    log.mock.restore()
  }
  assert.equal(log.mock.callCount(), 0, 'sem erro no 1º acesso')
  assert.deepEqual((await adesoesDo(tx, g.grupoId)).map(x => [x.id, x.loja_id]), [[adesaoId, g.lojaId]])
  assert.equal(await lojaDaFicha(tx, dona), g.lojaId)
  assert.equal(await lojaDaFicha(tx, espera), null)
  assert.deepEqual(await fichasSemLojaDoCron(tx),
    [{ grupo: nomeDoGrupo('LojaTomada'), criadas: 0, links: 0, erro: 'adesão de Ficha da espera sem loja: não foi cobrada' }])
}))

test('duas fichas sem loja num grupo de uma loja só: nenhuma é ligada, porque o banco não escolhe entre duas, e as duas aparecem como não cobradas', () => noEspelho(async tx => {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'DuasSemLoja', cnpj: cnpjDeTeste() })
  const a = await semearAdesao(tx, g)
  const b = await semearAdesao(tx, g)
  await tx.execute(sql`update adesoes_mova set loja = 'Ficha A' where id = ${a}`)
  await tx.execute(sql`update adesoes_mova set loja = 'Ficha B' where id = ${b}`)
  await comAcesso(tx, g.grupoId)
  const r = await fichasSemLojaDoCron(tx)
  assert.deepEqual(r.map(x => x.erro), ['adesão de Ficha A sem loja: não foi cobrada', 'adesão de Ficha B sem loja: não foi cobrada'])
  assert.deepEqual([await lojaDaFicha(tx, a), await lojaDaFicha(tx, b)], [null, null])
}))

test('loja desativada com a ficha dela, em grupo em que outra loja cobra: sem linha; sem a outra, uma linha por ficha', () => noEspelho(async tx => {
  const g = await grupoComDuasFichas(tx, 'FechouUma')
  await tx.execute(sql`update adesoes_mova set loja = 'Ficha A' where id = ${g.fichaA}`)
  await tx.execute(sql`update adesoes_mova set loja = 'Ficha B' where id = ${g.fichaB}`)
  await comAcesso(tx, g.grupoId)
  await tx.execute(sql`update lojas set ativa = false where id = ${g.lojaId}`)
  assert.deepEqual(await fichasSemLojaDoCron(tx), [])
  await tx.execute(sql`update lojas set ativa = false where id = ${g.segunda}`)
  assert.deepEqual((await fichasSemLojaDoCron(tx)).map(x => x.erro), [
    `adesão de Ficha A ligada à loja desativada ${nomeDeTeste(PREFIXO, 'FechouUma', 'Loja')}: não foi cobrada`,
    `adesão de Ficha B ligada à loja desativada ${nomeDeTeste(PREFIXO, 'FechouUma', 'Segunda')}: não foi cobrada`])
}))

// Cada falha forçada precisa de uma ficha que o passo ligaria: grupo de uma loja, ficha sem loja.
async function fichaQueOPassoLigaria(tx: Executor, nome: string) {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj: cnpjDeTeste() })
  const ficha = await semearAdesao(tx, g, { versao: 2 })
  await tx.execute(sql.raw(`alter table adesoes_mova add constraint falha_forcada check (loja_id is null)`))
  return { ...g, ficha }
}

test('1º acesso: a falha ao ligar a ficha não desfaz a data: vai para o log e a ficha fica para o cron', () => noEspelho(async tx => {
  const g = await fichaQueOPassoLigaria(tx, 'FalhaNoAcesso')
  const log = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(await registrarPrimeiroAcesso(g.grupoId, AGORA, tx), { adesaoId: null })
  } finally {
    log.mock.restore()
  }
  assert.equal(log.mock.callCount(), 1)
  assert.match(String(log.mock.calls[0].arguments[0]), /\[primeiro-acesso\] ficha sem loja não ligada, fica para o cron/)
  assert.equal(new Date((await primeiroAcessoDe(tx, g.grupoId))!).toISOString(), AGORA.toISOString())
  assert.equal(await lojaDaFicha(tx, g.ficha), null)
}))

test('cron: a falha ao ligar as fichas vira uma linha de erro no resultado, e o resto da transação segue usável', () => noEspelho(async tx => {
  const g = await fichaQueOPassoLigaria(tx, 'FalhaNoCron')
  await comAcesso(tx, g.grupoId)
  const r = await fichasSemLojaDoCron(tx)
  assert.equal(r.length, 1)
  assert.equal(r[0].grupo, 'fichas sem loja')
  assert.match(r[0].erro ?? '', /^passo das fichas sem loja falhou: /)
  assert.equal(await lojaDaFicha(tx, g.ficha), null, 'o savepoint isolou a falha: a transação do teste responde')
}))

test('o 1º acesso de um grupo só liga a ficha dele: a de outro grupo que paga, também sem loja, fica como estava até o cron', () => noEspelho(async tx => {
  const a = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'EscopoA', cnpj: cnpjDeTeste() })
  const b = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'EscopoB', cnpj: cnpjDeTeste() })
  const fichaA = await semearAdesao(tx, a)
  const fichaB = await semearAdesao(tx, b)
  await comAcesso(tx, b.grupoId)
  await registrarPrimeiroAcesso(a.grupoId, AGORA, tx)
  assert.deepEqual([await lojaDaFicha(tx, fichaA), await lojaDaFicha(tx, fichaB)], [a.lojaId, null])
  assert.deepEqual(await fichasSemLojaDoCron(tx), [], 'o cron liga a que sobrou')
  assert.equal(await lojaDaFicha(tx, fichaB), b.lojaId)
}))

// ─── Ligar a ficha à loja (admin_geral, #704 PR4) ──────────────────────────────
const lojaDe = (tx: Executor, id: string) => linhas<{ loja_id: string | null }>(tx, sql`select loja_id from adesoes_mova where id = ${id}`).then(r => r[0].loja_id)

test('ligar a ficha a uma loja que já tem outra ficha: a frase diz de quem é, e a ficha não muda', () => noEspelho(async tx => {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'JaLigada', cnpj: cnpjDeTeste() })
  const primeira = await semearAdesao(tx, g, { lojaId: g.lojaId })
  const segunda = await semearAdesao(tx, g)
  await tx.execute(sql`update adesoes_mova set loja = 'Ficha da primeira' where id = ${primeira}`)
  const r = await ligarFichaALoja({ adesaoId: segunda, lojaId: g.lojaId, usuarioId: randomUUID() }, tx, AGORA)
  assert.deepEqual(r, { ok: false, erro: 'Esta loja já está ligada à adesão de Ficha da primeira' })
  assert.equal(await lojaDe(tx, segunda), null)
}))

// A loja A, com ficha e cobrança, não impede ligar a ficha da B: a trava do grupo que já cobrou é só para a cobrança em loja sem ficha.
test('duas fichas no grupo que já teve o 1º acesso: ligar cada uma à sua loja cria a adesão de cada loja, que vence no dia da ligação e nasce sem link', () => noEspelho(async tx => {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'LigaDuas', cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(tx, g.grupoId, nomeDeTeste(PREFIXO, 'LigaDuas', 'Segunda'))
  const fichaA = await semearAdesao(tx, g, { versao: 2, taxa: '399' })
  const fichaB = await semearAdesao(tx, g, { versao: 2, taxa: '599' })
  await tx.execute(sql`update grupos set primeiro_acesso_em = '2026-11-09T15:00:00Z' where id = ${g.grupoId}`)
  for (const [adesaoId, lojaId] of [[fichaA, g.lojaId], [fichaB, segunda]]) {
    assert.deepEqual(await ligarFichaALoja({ adesaoId, lojaId, usuarioId: randomUUID() }, tx, AGORA), { ok: true })
  }
  // Aqui o cron do outro arquivo não alcança (transação desfeita): o dia e o link da adesão ficam como a ligação os deixou.
  assert.deepEqual((await adesoesDo(tx, g.grupoId)).map(x => [x.loja_id, x.valor, x.vencimento, x.tem_link]),
    [[g.lojaId, '399.00', '2026-12-15', false], [segunda, '599.00', '2026-12-15', false]])
}))

test('a adesão que o banco recusa não desfaz a ligação: a ficha fica ligada, a falha vai para o log e a transação segue usável', () => noEspelho(async tx => {
  const g = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'LigaFalha', cnpj: cnpjDeTeste() })
  const ficha = await semearAdesao(tx, g, { versao: 2 })
  await tx.execute(sql`update grupos set primeiro_acesso_em = '2026-11-09T15:00:00Z' where id = ${g.grupoId}`)
  await tx.execute(sql.raw(`alter table mensalidades add constraint falha_forcada check (tipo <> 'adesao')`))
  const log = mock.method(console, 'error', () => {})
  try {
    assert.deepEqual(await ligarFichaALoja({ adesaoId: ficha, lojaId: g.lojaId, usuarioId: randomUUID() }, tx, AGORA), { ok: true })
  } finally {
    log.mock.restore()
  }
  assert.equal(log.mock.callCount(), 1)
  assert.match(String(log.mock.calls[0].arguments[0]), /\[ligar-loja\] adesão não criada, fica para o cron/)
  assert.equal(await lojaDe(tx, ficha), g.lojaId)
  assert.deepEqual(await adesoesDo(tx, g.grupoId), [])
}))
