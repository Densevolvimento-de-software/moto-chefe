// Teste de banco das migrações 0256 (mensalidade por loja, ADR-0028, #704), que só expande, e 0257, que tira as três uniques por grupo.
//
// Parte 1: o SQL do arquivo da migração sobre dados "de antes". O banco do teste já tem a 0256 e a 0257 aplicadas, e os arquivos
// do test:db rodam em paralelo nele: alterar `mensalidades` ou `adesoes_mova` de verdade seguraria lock que outro arquivo
// espera. Por isso o `before` cria um schema só deste processo com cópias das tabelas (`create table ... like ... including
// all`: colunas, defaults, NOT NULL, checks e índices), tira delas o que a 0256 pôs, e cada teste roda o arquivo da migração
// ali, em transação desfeita, com `search_path = <schema>, pg_catalog`: o SQL só enxerga as cópias.
// Parte 2: o schema real, como o `migrate.ts` o deixou (com a 0257): o SQL que o código anterior ainda manda (insert sem `loja_id` e
// `on conflict do nothing` sem alvo, como em `gerar.ts` e `adesao.ts`) e as recusas do gatilho. Só linhas do próprio teste.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, type Executor, type ExecutorComSavepoint, idDoInsert, nomeDeTeste, recusado, semearAdesao, semearContaBase, semearGrupo, semearLoja } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const PREFIXO = 'MPL704'
const MIGRACAO = readFileSync('src/lib/db/migrations/0256_mensalidade_por_loja.sql', 'utf8')
const MIGRACAO_0257 = readFileSync('src/lib/db/migrations/0257_mensalidade_sem_unique_por_grupo.sql', 'utf8')
const FRASE_CD = 'O CD não paga mensalidade'
const FRASE_OUTRO_GRUPO = 'A loja é de outro grupo'

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db

const espelho = `mig704_${process.pid}`
const TABELAS_ESPELHADAS = ['contas', 'grupos', 'lojas', 'mensalidades', 'adesoes_mova', 'contratos_adesao']

// Estado de antes da 0256: a cópia do schema real traz o que a 0256 pôs, e sai junto com a coluna (levam o NOT NULL, as
// uniques e o check que a citam). `if exists` deixa o espelho montar também num banco que ainda não tem a 0256. As três uniques por
// grupo (0128, 0179, 0127) a 0257 tirou do schema real: entram de volta na cópia, que é o estado em que a 0256 e a 0257 rodam.
async function criarEspelho() {
  await db.execute(sql.raw(`drop schema if exists ${espelho} cascade`))
  await db.execute(sql.raw(`create schema ${espelho}`))
  for (const t of TABELAS_ESPELHADAS) await db.execute(sql.raw(`create table ${espelho}.${t} (like public.${t} including all)`))
  await db.execute(sql.raw(`alter table ${espelho}.mensalidades drop column if exists loja_id`))
  await db.execute(sql.raw(`alter table ${espelho}.adesoes_mova drop column if exists loja_id, drop column if exists loja_ligada_em`))
  await db.execute(sql.raw(`alter table ${espelho}.mensalidades add constraint mensalidades_grupo_competencia unique (grupo_id, competencia)`))
  await db.execute(sql.raw(`create unique index mensalidades_uma_adesao_por_grupo on ${espelho}.mensalidades (grupo_id) where tipo = 'adesao'`))
  await db.execute(sql.raw(`create unique index adesoes_mova_grupo_id_unico on ${espelho}.adesoes_mova (grupo_id) where grupo_id is not null`))
  // Os dois índices por grupo são da 0257 (o `like including all` os copiou do schema real); antes dela não existem.
  await db.execute(sql.raw(`drop index ${espelho}.mensalidades_grupo_id_idx`))
  await db.execute(sql.raw(`drop index ${espelho}.adesoes_mova_grupo_id_idx`))
  // Sem os gatilhos de CNPJ do grupo (0227), a cópia não preenche cnpj_grupo_id; este teste não lê CNPJ.
  await db.execute(sql.raw(`alter table ${espelho}.lojas drop constraint if exists lojas_cnpj_por_tipo_check`))
}

before(async () => {
  ;({ db } = await import('@/lib/db'))
  await criarEspelho()
})

after(async () => {
  if (db) await db.execute(sql.raw(`drop schema if exists ${espelho} cascade`))
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
// Tudo que o teste grava se desfaz no fim; erro de asserção passa como veio.
async function emTransacaoDesfeita(corpo: (tx: Tx) => Promise<void>) {
  try {
    await db.transaction(async tx => { await corpo(tx); throw new Desfazer() })
  } catch (e) {
    if (!(e instanceof Desfazer)) throw e
  }
}
const noEspelho = (corpo: (tx: Tx) => Promise<void>) => emTransacaoDesfeita(async tx => {
  await tx.execute(sql.raw(`set local search_path = ${espelho}, pg_catalog`))
  await corpo(tx)
})

const linhas = async <T>(tx: Executor, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: T[] }).rows

const novoGrupo = (tx: Executor, nome: string) => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj: cnpjDeTeste() })
const semearCd = (tx: Executor, grupoId: string) =>
  idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values ('CD', 'C', 'R', ${grupoId}, 'cd') returning id`)

// Cobrança no formato de antes da 0256 (sem loja), a que um grupo cobrado hoje tem.
const cobranca = (tx: Executor, grupoId: string) => tx.execute(sql`
  insert into mensalidades (grupo_id, competencia, valor, vencimento) values (${grupoId}, '2099-01', 499.00, '2099-01-10')`)

// Uma de cada estado, com os campos que a migração não pode mexer (valores, vencimentos, link, mp_*).
const cobrancasDeTodosOsEstados = (tx: Executor, grupoId: string) => tx.execute(sql`
  insert into mensalidades (grupo_id, tipo, competencia, valor, taxa_implantacao, acrescimo, vencimento, status,
    mp_preference_id, mp_payment_id, link_pagamento, pago_em, aviso_vencimento_em) values
  (${grupoId}, 'mensalidade', '2020-01', 499.00, 399.00, 0, '2020-01-10', 'paga', 'pref-1', 'pag-1', 'https://mp.invalid/1', '2020-01-09T12:00:00Z', null),
  (${grupoId}, 'mensalidade', '2020-02', 499.00, 0, 12.50, '2020-02-10', 'aberta', 'pref-2', null, 'https://mp.invalid/2', null, '2020-02-10T11:00:00Z'),
  (${grupoId}, 'mensalidade', '2099-03', 499.00, 0, 0, '2099-03-10', 'aberta', null, null, null, null, null),
  (${grupoId}, 'mensalidade', '2020-04', 599.90, 0, 0, '2020-04-10', 'cancelada', null, null, null, null, null),
  (${grupoId}, 'adesao', null, 399.00, 399.00, 0, '2019-12-01', 'paga', 'pref-a', 'pag-a', 'https://mp.invalid/a', '2019-12-01T15:00:00Z', null)`)

// Com a loja informada, como o código novo vai mandar; a adesão não tem competência.
const mensalidadeComLoja = (tx: Executor, grupoId: string, lojaId: string, tipo: 'mensalidade' | 'adesao' = 'mensalidade') => tx.execute(sql`
  insert into mensalidades (grupo_id, loja_id, tipo, competencia, valor, vencimento)
  values (${grupoId}, ${lojaId}, ${tipo}, ${tipo === 'adesao' ? null : '2099-02'}, 499.00, '2099-02-10')`)
const fichaComLoja = (tx: Executor, grupoId: string | null, lojaId: string) => idDoInsert(tx, sql`
  insert into adesoes_mova (loja, responsavel, celular, cnpj_arquivo_path, store_login, usuarios, grupo_id, loja_id)
  values ('Loja', 'Resp', '35999999999', 'x', 'login', '[]'::jsonb, ${grupoId}, ${lojaId}) returning id`)

// Tudo da linha, menos o que a 0256 acrescenta: igual antes e depois, se a migração só preencheu a loja.
const cobrancasSemLoja = (tx: Executor, grupoId: string) =>
  linhas(tx, sql`select to_jsonb(m) - 'loja_id' as linha from mensalidades m where m.grupo_id = ${grupoId} order by m.id`)
const lojasDasCobrancas = async (tx: Executor, grupoId: string) =>
  (await linhas<{ loja_id: string | null }>(tx, sql`select loja_id from mensalidades where grupo_id = ${grupoId}`)).map(l => l.loja_id)
const fichasSemLoja = (tx: Executor, grupoId: string) =>
  linhas(tx, sql`select to_jsonb(a) - 'loja_id' - 'loja_ligada_em' as linha from adesoes_mova a where a.grupo_id = ${grupoId}`)
const lojaDaFicha = async (tx: Executor, grupoId: string) =>
  (await linhas<{ loja_id: string | null; loja_ligada_em: string | null }>(tx, sql`select loja_id, loja_ligada_em from adesoes_mova where grupo_id = ${grupoId}`))[0]
const fichaPorId = async (tx: Executor, id: string) =>
  (await linhas<{ grupo_id: string | null; loja_id: string | null; loja_ligada_em: string | null }>(tx, sql`
    select grupo_id, loja_id, loja_ligada_em from adesoes_mova where id = ${id}`))[0]

const rodarMigracao = (tx: Executor) => tx.execute(sql.raw(MIGRACAO))
const rodarMigracao0257 = (tx: Executor) => tx.execute(sql.raw(MIGRACAO_0257))
// Aborta no savepoint: a transação do teste segue de pé para conferir que nada ficou. P0001 é o `raise exception` sem código.
const migracaoAbortada = (tx: ExecutorComSavepoint, frase: string) => recusado(tx, sp => rodarMigracao(sp), { codigo: 'P0001', mensagem: frase })
const colunasDaLoja = async (tx: Executor) =>
  (await linhas<{ tabela: string; coluna: string }>(tx, sql`select table_name as tabela, column_name as coluna from information_schema.columns
    where table_schema = ${espelho} and column_name in ('loja_id', 'loja_ligada_em') order by 1, 2`)).map(c => `${c.tabela}.${c.coluna}`)

// ─── Parte 1: o SQL da migração sobre dados de antes ─────────────────────────

test('o espelho começa no estado de antes da 0256: sem as colunas novas e com as três uniques por grupo', async () => {
  assert.deepEqual(await linhas(db, sql`select 1 from information_schema.columns where table_schema = ${espelho} and column_name in ('loja_id', 'loja_ligada_em')`), [])
  const [{ n }] = await linhas<{ n: number }>(db, sql`select count(*)::int as n from pg_indexes where schemaname = ${espelho}
    and tablename in ('mensalidades', 'adesoes_mova') and indexdef like '%UNIQUE%(grupo_id%'`)
  assert.equal(n, 3)
})

test('grupo de uma loja com cobranças paga, aberta, vencida, cancelada, adesão e ficha: tudo ganha a loja e o resto fica igual', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Backfill')
  await cobrancasDeTodosOsEstados(tx, base.grupoId)
  await semearAdesao(tx, base)
  const cobrancasAntes = await cobrancasSemLoja(tx, base.grupoId)
  const fichasAntes = await fichasSemLoja(tx, base.grupoId)
  assert.equal(cobrancasAntes.length, 5)

  await rodarMigracao(tx)

  assert.deepEqual(await cobrancasSemLoja(tx, base.grupoId), cobrancasAntes)
  assert.deepEqual(await lojasDasCobrancas(tx, base.grupoId), Array(5).fill(base.lojaId))
  assert.deepEqual(await fichasSemLoja(tx, base.grupoId), fichasAntes)
  // loja_ligada_em fica nulo nas fichas de hoje: só a ficha ligada a uma loja nova leva a data.
  assert.deepEqual(await lojaDaFicha(tx, base.grupoId), { loja_id: base.lojaId, loja_ligada_em: null })
}))

test('grupo com uma loja e um CD: cobrança e ficha vão para a loja, não para o CD', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Com CD')
  const cd = await semearCd(tx, base.grupoId)
  await cobranca(tx, base.grupoId)
  await semearAdesao(tx, base)

  await rodarMigracao(tx)

  assert.deepEqual(await lojasDasCobrancas(tx, base.grupoId), [base.lojaId])
  assert.equal((await lojaDaFicha(tx, base.grupoId)).loja_id, base.lojaId)
  assert.notEqual(base.lojaId, cd)
}))

test('grupo com duas lojas pagantes e uma desativada: a cobrança vai para a ativa', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Uma desativada')
  const desativada = await semearLoja(tx, base.grupoId, nomeDeTeste(PREFIXO, 'Uma desativada', 'Antiga'))
  await tx.execute(sql`update lojas set ativa = false where id = ${desativada}`)
  await cobranca(tx, base.grupoId)

  await rodarMigracao(tx)

  assert.deepEqual(await lojasDasCobrancas(tx, base.grupoId), [base.lojaId])
}))

test('aborta com a contagem se um grupo com cobrança tem duas lojas pagantes ativas, e nada fica gravado', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Duas lojas')
  await semearLoja(tx, base.grupoId, nomeDeTeste(PREFIXO, 'Duas lojas', 'Segunda'))
  await cobranca(tx, base.grupoId)

  await migracaoAbortada(tx, '0256: grupos sem uma loja pagante única (com cobrança 1, fichas 0)')

  assert.deepEqual(await colunasDaLoja(tx), [])
}))

test('aborta com a contagem se grupos com cobrança não têm loja pagante: um sem loja nenhuma e outro só com o CD', () => noEspelho(async tx => {
  const semLoja = await novoGrupo(tx, 'Sem loja')
  await tx.execute(sql`delete from lojas where id = ${semLoja.lojaId}`)
  const soCd = await novoGrupo(tx, 'So CD')
  await tx.execute(sql`delete from lojas where id = ${soCd.lojaId}`)
  await semearCd(tx, soCd.grupoId)
  for (const g of [semLoja, soCd]) await cobranca(tx, g.grupoId)

  await migracaoAbortada(tx, '0256: grupos sem uma loja pagante única (com cobrança 2, fichas 0)')
}))

test('aborta com a contagem se a ficha está ligada a um grupo de duas lojas pagantes', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Ficha duas lojas')
  await semearLoja(tx, base.grupoId, nomeDeTeste(PREFIXO, 'Ficha duas lojas', 'Segunda'))
  await semearAdesao(tx, base)

  await migracaoAbortada(tx, '0256: grupos sem uma loja pagante única (com cobrança 0, fichas 1)')
}))

test('grupo com várias lojas e sem cobrança nem ficha não impede a migração; ficha de grupo sem loja pagante fica sem loja', () => noEspelho(async tx => {
  const isento = await novoGrupo(tx, 'Isento')
  await semearLoja(tx, isento.grupoId, nomeDeTeste(PREFIXO, 'Isento', 'Segunda'))
  const semLoja = await novoGrupo(tx, 'Ficha sem loja')
  await tx.execute(sql`delete from lojas where id = ${semLoja.lojaId}`)
  await semearCd(tx, semLoja.grupoId)
  await semearAdesao(tx, semLoja)

  await rodarMigracao(tx)

  assert.deepEqual(await lojaDaFicha(tx, semLoja.grupoId), { loja_id: null, loja_ligada_em: null })
}))

// ─── Parte 1b: a 0257, sobre o estado em que a 0256 deixou as tabelas ─────────

const unicasPorGrupo = (tx: Executor) => linhas<{ nome: string }>(tx, sql`
  select indexname as nome from pg_indexes where schemaname = ${espelho} and indexname in
    ('mensalidades_grupo_competencia', 'mensalidades_uma_adesao_por_grupo', 'adesoes_mova_grupo_id_unico') order by 1`)
const NOMES_POR_GRUPO = ['adesoes_mova_grupo_id_unico', 'mensalidades_grupo_competencia', 'mensalidades_uma_adesao_por_grupo']

test('antes da 0257, a 2ª loja do grupo não cobra a mesma competência, não tem a sua adesão nem a sua ficha; depois dela cabe tudo, e a mesma loja segue sem repetir', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Uniques')
  const segunda = await semearLoja(tx, base.grupoId, nomeDeTeste(PREFIXO, 'Uniques', 'Segunda'))
  await rodarMigracao(tx)
  await mensalidadeComLoja(tx, base.grupoId, base.lojaId)
  await mensalidadeComLoja(tx, base.grupoId, base.lojaId, 'adesao')
  await fichaComLoja(tx, base.grupoId, base.lojaId)
  await recusado(tx, sp => mensalidadeComLoja(sp, base.grupoId, segunda), { codigo: '23505', constraint: 'mensalidades_grupo_competencia' })
  await recusado(tx, sp => mensalidadeComLoja(sp, base.grupoId, segunda, 'adesao'), { codigo: '23505', constraint: 'mensalidades_uma_adesao_por_grupo' })
  await recusado(tx, sp => fichaComLoja(sp, base.grupoId, segunda), { codigo: '23505', constraint: 'adesoes_mova_grupo_id_unico' })
  assert.deepEqual((await unicasPorGrupo(tx)).map(u => u.nome), NOMES_POR_GRUPO)

  await rodarMigracao0257(tx)

  assert.deepEqual(await unicasPorGrupo(tx), [])
  await mensalidadeComLoja(tx, base.grupoId, segunda)
  await mensalidadeComLoja(tx, base.grupoId, segunda, 'adesao')
  await fichaComLoja(tx, base.grupoId, segunda)
  // As por loja, da 0256, seguram sozinhas.
  await recusado(tx, sp => mensalidadeComLoja(sp, base.grupoId, base.lojaId), { codigo: '23505', constraint: 'mensalidades_loja_competencia' })
  await recusado(tx, sp => mensalidadeComLoja(sp, base.grupoId, base.lojaId, 'adesao'), { codigo: '23505', constraint: 'mensalidades_uma_adesao_por_loja' })
  await recusado(tx, sp => fichaComLoja(sp, base.grupoId, base.lojaId), { codigo: '23505', constraint: 'adesoes_mova_loja_id_unico' })
}))

test('a 0257 não tira nada se faltar uma trava por loja da 0256, e diz qual', () => noEspelho(async tx => {
  await rodarMigracao(tx)
  await tx.execute(sql`alter table mensalidades drop constraint mensalidades_loja_competencia`)
  await tx.execute(sql`drop index adesoes_mova_loja_id_unico`)

  await recusado(tx, sp => rodarMigracao0257(sp), { codigo: 'P0001', mensagem: '0257: faltam as travas por loja da 0256 (adesoes_mova_loja_id_unico, mensalidades_loja_competencia)' })

  assert.deepEqual((await unicasPorGrupo(tx)).map(u => u.nome), NOMES_POR_GRUPO)
}))

test('a 0257 sobre dados reais: as cobranças e as fichas ficam como estavam, e ela não mexe nos gatilhos nem nas colunas', () => noEspelho(async tx => {
  const base = await novoGrupo(tx, 'Dados')
  await cobrancasDeTodosOsEstados(tx, base.grupoId)
  await semearAdesao(tx, base)
  await rodarMigracao(tx)
  const cobrancas = await cobrancasSemLoja(tx, base.grupoId)
  const fichas = await fichasSemLoja(tx, base.grupoId)
  const gatilhos = () => linhas(tx, sql`select tgname as nome from pg_trigger where not tgisinternal and tgrelid in (${sql.raw(`'${espelho}.mensalidades'::regclass, '${espelho}.adesoes_mova'::regclass`)}) order by 1`)
  const antes = await gatilhos()

  await rodarMigracao0257(tx)

  assert.deepEqual(await cobrancasSemLoja(tx, base.grupoId), cobrancas)
  assert.deepEqual(await fichasSemLoja(tx, base.grupoId), fichas)
  assert.deepEqual(await lojasDasCobrancas(tx, base.grupoId), Array(5).fill(base.lojaId))
  assert.deepEqual(await gatilhos(), antes)
  assert.ok(antes.length >= 2, 'os dois gatilhos da 0256 seguem')
}))

// ─── Parte 2: o schema real ──────────────────────────────────────────────────

// Os dois SQLs que o código da `dev` manda: sem `loja_id` e `on conflict do nothing` sem alvo (gerar.ts e adesao.ts).
const mensalidadeDoCodigoAnterior = (tx: Executor, grupoId: string) => linhas<{ id: string }>(tx, sql`
  insert into mensalidades (grupo_id, competencia, valor, taxa_implantacao, vencimento)
  values (${grupoId}, '2099-01', 499.00, 0, '2099-01-10') on conflict do nothing returning id`)
const adesaoDoCodigoAnterior = (tx: Executor, grupoId: string) => linhas<{ id: string }>(tx, sql`
  insert into mensalidades (grupo_id, tipo, competencia, valor, taxa_implantacao, vencimento)
  values (${grupoId}, 'adesao', null, 399.00, 399.00, '2099-01-10') on conflict do nothing returning id`)
const CODIGO_ANTERIOR = [mensalidadeDoCodigoAnterior, adesaoDoCodigoAnterior]

test('código anterior: grupo de uma loja (e um CD) grava com a loja e, rodando duas vezes, deixa uma linha só', () => emTransacaoDesfeita(async tx => {
  const base = await novoGrupo(tx, 'Código anterior')
  await semearCd(tx, base.grupoId)
  for (const inserir of CODIGO_ANTERIOR) {
    assert.equal((await inserir(tx, base.grupoId)).length, 1)
    assert.equal((await inserir(tx, base.grupoId)).length, 0)
  }
  assert.deepEqual(await lojasDasCobrancas(tx, base.grupoId), [base.lojaId, base.lojaId])
}))

test('código anterior: grupo de duas lojas pagantes, ou sem loja pagante, é recusado por NOT NULL (23502) em vez de gravar sem loja', () => emTransacaoDesfeita(async tx => {
  const duas = await novoGrupo(tx, 'Duas')
  await semearLoja(tx, duas.grupoId, nomeDeTeste(PREFIXO, 'Duas', 'Segunda'))
  const soCd = await novoGrupo(tx, 'So CD')
  await tx.execute(sql`delete from lojas where id = ${soCd.lojaId}`)
  await semearCd(tx, soCd.grupoId)
  for (const grupoId of [duas.grupoId, soCd.grupoId]) {
    for (const inserir of CODIGO_ANTERIOR) await recusado(tx, sp => inserir(sp, grupoId), { codigo: '23502', coluna: 'loja_id' })
    assert.deepEqual(await lojasDasCobrancas(tx, grupoId), [])
  }
}))

test('loja de CD ou de outro grupo (da mesma Conta ou de outra) é recusada na cobrança e na ficha; a loja do grupo passa', () => emTransacaoDesfeita(async tx => {
  const base = await novoGrupo(tx, 'Recusas')
  const cd = await semearCd(tx, base.grupoId)
  const outroGrupo = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Outro grupo', cnpj: cnpjDeTeste() })
  const outraConta = await novoGrupo(tx, 'Outra conta')
  for (const inserir of [mensalidadeComLoja, fichaComLoja]) {
    await recusado(tx, sp => inserir(sp, base.grupoId, cd), { codigo: '23514', mensagem: FRASE_CD })
    for (const alheia of [outroGrupo.lojaId, outraConta.lojaId]) {
      await recusado(tx, sp => inserir(sp, base.grupoId, alheia), { codigo: '23514', mensagem: FRASE_OUTRO_GRUPO })
    }
    await inserir(tx, base.grupoId, base.lojaId)
  }
}))

test('trocar a loja para a de CD ou a de outro grupo é recusado na cobrança e na ficha; mudar o grupo da cobrança deixando a loja também', () => emTransacaoDesfeita(async tx => {
  const base = await novoGrupo(tx, 'Trocas')
  const cd = await semearCd(tx, base.grupoId)
  const outro = await novoGrupo(tx, 'Outro')
  await mensalidadeComLoja(tx, base.grupoId, base.lojaId)
  await fichaComLoja(tx, base.grupoId, base.lojaId)
  for (const tabela of ['mensalidades', 'adesoes_mova']) {
    const atualizar = (sp: Executor, valor: string) => sp.execute(sql`update ${sql.raw(tabela)} set loja_id = ${valor} where grupo_id = ${base.grupoId}`)
    await recusado(tx, sp => atualizar(sp, cd), { codigo: '23514', mensagem: FRASE_CD })
    await recusado(tx, sp => atualizar(sp, outro.lojaId), { codigo: '23514', mensagem: FRASE_OUTRO_GRUPO })
  }
  await recusado(tx, sp => sp.execute(sql`update mensalidades set grupo_id = ${outro.grupoId} where grupo_id = ${base.grupoId}`),
    { codigo: '23514', mensagem: FRASE_OUTRO_GRUPO })
}))

// /admin/adesoes liga, troca e desliga o grupo da ficha mexendo só em grupo_id (vincularGrupoAction). A loja que o backfill
// pôs na ficha não pode prendê-la ao grupo antigo: a ficha acompanha o grupo, como no backfill, e perde a data de ligação.
const fichaDeUmaLoja = async (tx: Executor, nome: string) => {
  const base = await novoGrupo(tx, nome)
  const ficha = await fichaComLoja(tx, base.grupoId, base.lojaId)
  await tx.execute(sql`update adesoes_mova set loja_ligada_em = now() where id = ${ficha}`)
  assert.notEqual((await fichaPorId(tx, ficha)).loja_ligada_em, null)
  return ficha
}
const mudarGrupoDaFicha = (tx: Executor, ficha: string, grupoId: string | null) =>
  tx.execute(sql`update adesoes_mova set grupo_id = ${grupoId} where id = ${ficha}`)

test('ficha com a loja do grupo: desligar o grupo grava, e a ficha fica sem loja e sem data de ligação', () => emTransacaoDesfeita(async tx => {
  const ficha = await fichaDeUmaLoja(tx, 'Desligar')

  await mudarGrupoDaFicha(tx, ficha, null)

  assert.deepEqual(await fichaPorId(tx, ficha), { grupo_id: null, loja_id: null, loja_ligada_em: null })
}))

test('ficha com a loja do grupo: trocar para um grupo de uma loja (e um CD) grava com a loja desse grupo', () => emTransacaoDesfeita(async tx => {
  const ficha = await fichaDeUmaLoja(tx, 'Trocar')
  const destino = await novoGrupo(tx, 'Destino')
  await semearCd(tx, destino.grupoId)

  await mudarGrupoDaFicha(tx, ficha, destino.grupoId)

  assert.deepEqual(await fichaPorId(tx, ficha), { grupo_id: destino.grupoId, loja_id: destino.lojaId, loja_ligada_em: null })
}))

test('ficha com a loja do grupo: trocar para um grupo de duas lojas pagantes grava sem loja', () => emTransacaoDesfeita(async tx => {
  const ficha = await fichaDeUmaLoja(tx, 'Trocar duas')
  const destino = await novoGrupo(tx, 'Destino duas')
  await semearLoja(tx, destino.grupoId, nomeDeTeste(PREFIXO, 'Destino duas', 'Segunda'))

  await mudarGrupoDaFicha(tx, ficha, destino.grupoId)

  assert.deepEqual(await fichaPorId(tx, ficha), { grupo_id: destino.grupoId, loja_id: null, loja_ligada_em: null })
}))

test('ficha sem grupo: ligar a um grupo de uma loja grava com a loja dele', () => emTransacaoDesfeita(async tx => {
  const ficha = await idDoInsert(tx, sql`insert into adesoes_mova (loja, responsavel, celular, cnpj_arquivo_path, store_login, usuarios)
    values ('Loja', 'Resp', '35999999999', 'x', 'login', '[]'::jsonb) returning id`)
  const destino = await novoGrupo(tx, 'Ligar')
  assert.deepEqual(await fichaPorId(tx, ficha), { grupo_id: null, loja_id: null, loja_ligada_em: null })

  await mudarGrupoDaFicha(tx, ficha, destino.grupoId)

  assert.deepEqual(await fichaPorId(tx, ficha), { grupo_id: destino.grupoId, loja_id: destino.lojaId, loja_ligada_em: null })
}))

test('ficha: trocar o grupo e a loja no mesmo update vale a loja informada, com a data de ligação, e ela é conferida', () => emTransacaoDesfeita(async tx => {
  const ficha = await fichaDeUmaLoja(tx, 'Trocar e ligar')
  const destino = await novoGrupo(tx, 'Destino ligar')
  const segunda = await semearLoja(tx, destino.grupoId, nomeDeTeste(PREFIXO, 'Destino ligar', 'Segunda'))
  const outro = await novoGrupo(tx, 'Outro ligar')

  await recusado(tx, sp => sp.execute(sql`update adesoes_mova set grupo_id = ${destino.grupoId}, loja_id = ${outro.lojaId} where id = ${ficha}`),
    { codigo: '23514', mensagem: FRASE_OUTRO_GRUPO })
  await tx.execute(sql`update adesoes_mova set grupo_id = ${destino.grupoId}, loja_id = ${segunda}, loja_ligada_em = now() where id = ${ficha}`)

  const depois = await fichaPorId(tx, ficha)
  assert.deepEqual([depois.grupo_id, depois.loja_id], [destino.grupoId, segunda])
  assert.notEqual(depois.loja_ligada_em, null)
}))

test('ficha: ligar à loja do grupo passa; loja sem grupo na ficha é recusada pelo check; ficha de grupo sem loja segue possível', () => emTransacaoDesfeita(async tx => {
  const base = await novoGrupo(tx, 'Ficha')
  await semearAdesao(tx, base)
  assert.deepEqual(await lojaDaFicha(tx, base.grupoId), { loja_id: null, loja_ligada_em: null })
  await tx.execute(sql`update adesoes_mova set loja_id = ${base.lojaId}, loja_ligada_em = now() where grupo_id = ${base.grupoId}`)
  assert.equal((await lojaDaFicha(tx, base.grupoId)).loja_id, base.lojaId)
  await recusado(tx, sp => fichaComLoja(sp, null, base.lojaId), { codigo: '23514', constraint: 'adesoes_mova_loja_com_grupo' })
}))

test('schema real: as uniques por grupo saíram, as por loja ficam, a FK é simples e as colunas têm a nulidade combinada', async () => {
  const constraints = await linhas<{ nome: string; tipo: string; referencia: string | null }>(db, sql`
    select conname as nome, contype as tipo, case when contype = 'f' then confrelid::regclass::text end as referencia from pg_constraint
    where conrelid in ('public.mensalidades'::regclass, 'public.adesoes_mova'::regclass)
      and conname in ('mensalidades_grupo_competencia', 'mensalidades_loja_competencia', 'mensalidades_loja_id_fkey',
        'adesoes_mova_loja_id_fkey', 'adesoes_mova_loja_com_grupo') order by 1`)
  assert.deepEqual(constraints.map(c => [c.nome, c.tipo, c.referencia]), [
    ['adesoes_mova_loja_com_grupo', 'c', null],
    ['adesoes_mova_loja_id_fkey', 'f', 'lojas'],
    ['mensalidades_loja_competencia', 'u', null],
    ['mensalidades_loja_id_fkey', 'f', 'lojas'],
  ])
  const indices = await linhas<{ nome: string }>(db, sql`select indexname as nome from pg_indexes where schemaname = 'public'
    and indexname in ('mensalidades_uma_adesao_por_grupo', 'mensalidades_uma_adesao_por_loja', 'adesoes_mova_grupo_id_unico', 'adesoes_mova_loja_id_unico')
    and indexdef like 'CREATE UNIQUE INDEX%' and indexdef like '% WHERE %' order by 1`)
  assert.deepEqual(indices.map(i => i.nome), ['adesoes_mova_loja_id_unico', 'mensalidades_uma_adesao_por_loja'])
  // As consultas por grupo (layout, ligação das fichas, cron) seguem; sem estes viram varredura da tabela.
  const porGrupo = await linhas<{ nome: string }>(db, sql`select indexname as nome from pg_indexes where schemaname = 'public'
    and indexname in ('mensalidades_grupo_id_idx', 'adesoes_mova_grupo_id_idx') and indexdef not like 'CREATE UNIQUE%' order by 1`)
  assert.deepEqual(porGrupo.map(i => i.nome), ['adesoes_mova_grupo_id_idx', 'mensalidades_grupo_id_idx'])
  const colunas = await linhas<{ tabela: string; coluna: string; nulo: string }>(db, sql`
    select table_name as tabela, column_name as coluna, is_nullable as nulo from information_schema.columns
    where table_schema = 'public' and (table_name, column_name) in (('mensalidades', 'loja_id'), ('adesoes_mova', 'loja_id'), ('adesoes_mova', 'loja_ligada_em')) order by 1, 2`)
  assert.deepEqual(colunas.map(c => [c.tabela, c.coluna, c.nulo]), [
    ['adesoes_mova', 'loja_id', 'YES'], ['adesoes_mova', 'loja_ligada_em', 'YES'], ['mensalidades', 'loja_id', 'NO'],
  ])
})

test('schema real: um grupo de duas lojas tem uma cobrança por loja na mesma competência, uma adesão e uma ficha por loja; o código anterior segue recusado nele', () => emTransacaoDesfeita(async tx => {
  const base = await novoGrupo(tx, 'Duas cobram')
  const segunda = await semearLoja(tx, base.grupoId, nomeDeTeste(PREFIXO, 'Duas cobram', 'Segunda'))
  for (const lojaId of [base.lojaId, segunda]) {
    await mensalidadeComLoja(tx, base.grupoId, lojaId)
    await mensalidadeComLoja(tx, base.grupoId, lojaId, 'adesao')
    await fichaComLoja(tx, base.grupoId, lojaId)
  }
  assert.deepEqual((await lojasDasCobrancas(tx, base.grupoId)).sort(), [base.lojaId, base.lojaId, segunda, segunda].sort())
  // Sem a loja, o gatilho não escolhe entre duas: a recusa é a mesma de antes (NOT NULL).
  for (const inserir of CODIGO_ANTERIOR) await recusado(tx, sp => inserir(sp, base.grupoId), { codigo: '23502', coluna: 'loja_id' })
}))
