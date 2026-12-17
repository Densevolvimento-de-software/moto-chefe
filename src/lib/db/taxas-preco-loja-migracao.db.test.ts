// Teste de banco da migração 0262 (taxas e preço mínimo por loja, #882), que só expande.
//
// Parte 1: o SQL do arquivo da migração sobre dados "de antes". O banco do teste já tem a 0262 aplicada, e os arquivos do test:db
// rodam em paralelo nele. Por isso o `before` cria um schema só deste processo com cópias das tabelas que a migração lê
// (`create table ... like ... including all`: colunas, defaults, NOT NULL, checks e índices), e cada teste roda o arquivo da
// migração ali, em transação desfeita, com `search_path = <schema>, pg_catalog`: o `create table` e os `insert` do arquivo só
// enxergam as cópias, e as tabelas novas nascem no schema do teste. Mesmo jeito da 0256 (mensalidade-por-loja-migracao.db.test.ts).
// Parte 2: o schema real, como o `migrate.ts` o deixou: RLS, defaults, checks, cascata e o `schema.ts` igual ao banco.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getTableColumns, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { cnpjDeTeste, type Executor, type ExecutorComSavepoint, idDoInsert, recusado, semearCd, semearContaBase, semearGrupo, semearLoja } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const PREFIXO = 'MTP882'
const MIGRACAO = readFileSync('src/lib/db/migrations/0262_taxas_e_preco_por_loja.sql', 'utf8')

type Db = typeof import('@/lib/db')['db']
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
let db: Db
let schema: typeof import('@/lib/db/schema')

const espelho = `mig882_${process.pid}`
const TABELAS_ESPELHADAS = ['contas', 'grupos', 'lojas', 'configuracao_taxas', 'precificacao']

async function criarEspelho() {
  await db.execute(sql.raw(`drop schema if exists ${espelho} cascade`))
  await db.execute(sql.raw(`create schema ${espelho}`))
  for (const t of TABELAS_ESPELHADAS) await db.execute(sql.raw(`create table ${espelho}.${t} (like public.${t} including all)`))
  // Sem os gatilhos de CNPJ do grupo (0227), a cópia não preenche cnpj_grupo_id; este teste não lê CNPJ.
  await db.execute(sql.raw(`alter table ${espelho}.lojas drop constraint if exists lojas_cnpj_por_tipo_check`))
}

before(async () => {
  ;({ db } = await import('@/lib/db'))
  schema = await import('@/lib/db/schema')
  await criarEspelho()
})

after(async () => {
  if (db) await db.execute(sql.raw(`drop schema if exists ${espelho} cascade`))
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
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
const rodarMigracao = (tx: Executor) => tx.execute(sql.raw(MIGRACAO))

// A configuração e os preços do grupo como o código da v1.64.0 os grava, com valores que não se confundem entre colunas nem entre grupos.
async function semearTaxasDoGrupo(tx: Executor, grupoId: string, marca: number) {
  await tx.execute(sql`insert into configuracao_taxas (grupo_id, taxas_cartao, taxas_debito, taxas_link, taxas_financiamento,
    frete_valor_km, frete_km_gratis, frete_valor_fixo, imposto, padrao_simulador, custo_pix_taxa, atualizado_em) values (${grupoId},
    ${JSON.stringify({ 1: marca, 12: marca + 0.5 })}::jsonb, ${JSON.stringify({ 1: marca })}::jsonb, ${JSON.stringify({ 1: marca + 1 })}::jsonb,
    ${JSON.stringify({ 36: marca + 2 })}::jsonb, ${marca + 0.25}, ${marca}, ${marca * 10}, 0.0725, 'avista_12x', 0.002, '2026-11-20T12:00:00Z')`)
}
async function semearPrecosDoGrupo(tx: Executor, grupoId: string, marca: number) {
  // Um ativo com tudo preenchido, um inativo e um ativo só com o mínimo. As colunas de taxa da `precificacao` ficam de fora da cópia.
  await tx.execute(sql`insert into precificacao (grupo_id, nome, valor_minimo, taxas_cartao, custo, valor_12x, imagem_url, ativo, criado_em) values
    (${grupoId}, ${`Modelo A ${marca}`}, ${10000 + marca}, '{"12": 9}'::jsonb, ${7000 + marca}, ${12000 + marca}, 'https://exemplo.invalid/a.png', true, '2026-11-01T10:00:00Z'),
    (${grupoId}, ${`Modelo B ${marca}`}, ${9000 + marca}, '{}'::jsonb, null, null, null, false, '2026-11-02T10:00:00Z'),
    (${grupoId}, ${`Modelo C ${marca}`}, ${8000 + marca}, '{}'::jsonb, null, null, null, true, '2026-11-03T10:00:00Z')`)
}

// As tabelas de antes, inteiras: a migração não pode mexer em nenhuma linha delas.
const tabelasAntigas = async (tx: Executor) => ({
  taxas: await linhas(tx, sql`select to_jsonb(c) as linha from configuracao_taxas c order by c.grupo_id`),
  precos: await linhas(tx, sql`select to_jsonb(p) as linha from precificacao p order by p.id`),
})

// Valores do grupo na forma da linha da loja: o que a migração copia, sem a chave e sem o que fica só no grupo (custo do PIX; `taxa_pix` e as taxas da `precificacao`, que ninguém lê).
const taxasDoGrupo = (tx: Executor, grupoId: string) =>
  linhas(tx, sql`select to_jsonb(c) - 'grupo_id' - 'custo_pix_taxa' as linha from configuracao_taxas c where c.grupo_id = ${grupoId}`)
const taxasDaLoja = (tx: Executor, lojaId: string) =>
  linhas(tx, sql`select to_jsonb(t) - 'loja_id' as linha from configuracao_taxas_loja t where t.loja_id = ${lojaId}`)
const precosDoGrupo = (tx: Executor, grupoId: string) =>
  linhas(tx, sql`select to_jsonb(p) - 'id' - 'grupo_id' - 'taxa_pix' - 'taxas_cartao' - 'taxas_link' - 'taxas_financiamento' as linha from precificacao p
    where p.grupo_id = ${grupoId} order by p.nome`)
const precosDaLoja = (tx: Executor, lojaId: string) =>
  linhas(tx, sql`select to_jsonb(p) - 'id' - 'loja_id' as linha from precificacao_loja p where p.loja_id = ${lojaId} order by p.nome`)
const total = async (tx: Executor, tabela: 'configuracao_taxas_loja' | 'precificacao_loja') =>
  (await linhas<{ n: number }>(tx, sql.raw(`select count(*)::int as n from ${tabela}`)))[0].n

// ─── Parte 1: o SQL da migração sobre dados de antes ─────────────────────────

test('o espelho começa no estado de antes da 0262: sem as tabelas novas', async () => {
  assert.deepEqual(await linhas(db, sql`select 1 from information_schema.tables where table_schema = ${espelho}
    and table_name in ('configuracao_taxas_loja', 'precificacao_loja')`), [])
})

// Cenário 16 do plano.
test('grupo com 3 lojas, uma desativada, e um CD: as 3 lojas ficam iguais ao grupo, o CD sem linha e as tabelas de antes intactas', () => noEspelho(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Tres', cnpj: cnpjDeTeste() })
  const segunda = await semearLoja(tx, base.grupoId, `Segunda ${PREFIXO}`)
  const desativada = await semearLoja(tx, base.grupoId, `Desativada ${PREFIXO}`)
  await tx.execute(sql`update lojas set ativa = false where id = ${desativada}`)
  const cd = await semearCd(tx, base.grupoId, `CD ${PREFIXO}`)
  await semearTaxasDoGrupo(tx, base.grupoId, 3)
  await semearPrecosDoGrupo(tx, base.grupoId, 3)
  const antes = await tabelasAntigas(tx)
  const taxas = await taxasDoGrupo(tx, base.grupoId)
  const precos = await precosDoGrupo(tx, base.grupoId)
  assert.equal(taxas.length, 1)
  assert.equal(precos.length, 3)

  await rodarMigracao(tx)

  for (const loja of [base.lojaId, segunda, desativada]) {
    assert.deepEqual(await taxasDaLoja(tx, loja), taxas, `taxas de ${loja}`)
    assert.deepEqual(await precosDaLoja(tx, loja), precos, `preços de ${loja}`)
  }
  assert.deepEqual(await taxasDaLoja(tx, cd), [])
  assert.deepEqual(await precosDaLoja(tx, cd), [])
  assert.equal(await total(tx, 'configuracao_taxas_loja'), 3)
  assert.equal(await total(tx, 'precificacao_loja'), 9)
  assert.deepEqual(await tabelasAntigas(tx), antes)
}))

test('cada loja recebe só o que é do seu grupo; grupo sem configuração, grupo sem loja e Conta de fora não geram linha a mais nem erro', () => noEspelho(async tx => {
  const a = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: cnpjDeTeste() })
  const b = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: cnpjDeTeste() })
  const semConfiguracao = await semearGrupo(tx, a.contaId, { prefixo: PREFIXO, nome: 'SemConfig', cnpj: cnpjDeTeste() })
  const semLoja = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${`Sem loja ${PREFIXO}`}, ${cnpjDeTeste()}, ${a.contaId}) returning id`)
  await semearTaxasDoGrupo(tx, a.grupoId, 1)
  await semearPrecosDoGrupo(tx, a.grupoId, 1)
  await semearTaxasDoGrupo(tx, b.grupoId, 2)
  await semearPrecosDoGrupo(tx, b.grupoId, 2)
  // Configuração e preço que o grupo digitou antes de ter loja: não há para onde copiar.
  await semearTaxasDoGrupo(tx, semLoja, 4)
  await semearPrecosDoGrupo(tx, semLoja, 4)
  const antes = await tabelasAntigas(tx)

  await rodarMigracao(tx)

  assert.deepEqual(await taxasDaLoja(tx, a.lojaId), await taxasDoGrupo(tx, a.grupoId))
  assert.deepEqual(await precosDaLoja(tx, a.lojaId), await precosDoGrupo(tx, a.grupoId))
  assert.deepEqual(await taxasDaLoja(tx, b.lojaId), await taxasDoGrupo(tx, b.grupoId))
  assert.deepEqual(await precosDaLoja(tx, b.lojaId), await precosDoGrupo(tx, b.grupoId))
  assert.notDeepEqual(await taxasDaLoja(tx, a.lojaId), await taxasDaLoja(tx, b.lojaId))
  assert.deepEqual(await taxasDaLoja(tx, semConfiguracao.lojaId), [])
  assert.deepEqual(await precosDaLoja(tx, semConfiguracao.lojaId), [])
  assert.equal(await total(tx, 'configuracao_taxas_loja'), 2)
  assert.equal(await total(tx, 'precificacao_loja'), 6)
  assert.deepEqual(await tabelasAntigas(tx), antes)
}))

// ─── Parte 2: o schema real, como o migrate.ts o deixou ──────────────────────

const TABELAS_NOVAS = ['configuracao_taxas_loja', 'precificacao_loja']

test('as tabelas novas têm RLS ligada, nenhuma policy e nenhum acesso para o login comum', async () => {
  const rls = await linhas<{ relname: string; relrowsecurity: boolean }>(db, sql`select c.relname, c.relrowsecurity from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relname = any(${sql.param(TABELAS_NOVAS)}::text[]) order by 1`)
  assert.deepEqual(rls, TABELAS_NOVAS.map(relname => ({ relname, relrowsecurity: true })).sort((x, y) => x.relname.localeCompare(y.relname)))
  assert.deepEqual(await linhas(db, sql`select tablename from pg_policies where schemaname = 'public' and tablename = any(${sql.param(TABELAS_NOVAS)}::text[])`), [])
  for (const papel of ['anon', 'authenticated']) {
    for (const tabela of TABELAS_NOVAS) {
      assert.deepEqual(await linhas(db, sql`select has_table_privilege(${papel}, ${`public.${tabela}`}, 'select, insert, update, delete') as ok`), [{ ok: false }], `${papel} em ${tabela}`)
    }
  }
})

test('os padrões, os checks e a cascata das tabelas novas', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Padroes', cnpj: cnpjDeTeste() })
  await tx.execute(sql`insert into configuracao_taxas_loja (loja_id) values (${base.lojaId})`)
  const [taxas] = await linhas<Record<string, unknown>>(tx, sql`select taxas_cartao, taxas_debito, taxas_link, taxas_financiamento,
    frete_valor_km::text as frete_valor_km, frete_km_gratis, frete_valor_fixo::text as frete_valor_fixo, imposto::text as imposto, padrao_simulador
    from configuracao_taxas_loja where loja_id = ${base.lojaId}`)
  assert.deepEqual(taxas, {
    taxas_cartao: {}, taxas_debito: {}, taxas_link: {}, taxas_financiamento: {},
    frete_valor_km: '3.00', frete_km_gratis: 40, frete_valor_fixo: '0.00', imposto: '0.0600', padrao_simulador: 'taxas',
  })
  await recusado(tx as unknown as ExecutorComSavepoint, sp => sp.execute(sql`update configuracao_taxas_loja set padrao_simulador = 'outro' where loja_id = ${base.lojaId}`),
    { codigo: '23514', constraint: 'configuracao_taxas_loja_padrao_simulador_check' })

  await tx.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo) values (${base.lojaId}, 'Modelo', 100)`)
  const [preco] = await linhas<Record<string, unknown>>(tx, sql`select custo, valor_12x, imagem_url, ativo from precificacao_loja where loja_id = ${base.lojaId}`)
  assert.deepEqual(preco, { custo: null, valor_12x: null, imagem_url: null, ativo: true })
  await recusado(tx as unknown as ExecutorComSavepoint, sp => sp.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, valor_12x) values (${base.lojaId}, 'Zero', 100, 0)`),
    { codigo: '23514', constraint: 'precificacao_loja_valor_12x_check' })

  // A linha não existe sem a loja: apagar a loja leva as duas junto.
  const desativavel = await semearLoja(tx, base.grupoId, `Apagavel ${PREFIXO}`)
  await tx.execute(sql`insert into configuracao_taxas_loja (loja_id) values (${desativavel})`)
  await tx.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo) values (${desativavel}, 'Modelo', 100)`)
  await tx.execute(sql`delete from lojas where id = ${desativavel}`)
  assert.deepEqual(await taxasDaLoja(tx, desativavel), [])
  assert.deepEqual(await precosDaLoja(tx, desativavel), [])
}))

// O schema.ts descreve as tabelas como a 0262 as criou: mesmos nomes de coluna e mesma obrigatoriedade.
test('schema.ts tem as mesmas colunas, com a mesma obrigatoriedade, que as tabelas criadas pela 0262', async () => {
  const doBanco = async (tabela: string) => (await linhas<{ coluna: string; anulavel: boolean }>(db, sql`select column_name as coluna, is_nullable = 'YES' as anulavel
    from information_schema.columns where table_schema = 'public' and table_name = ${tabela} order by 1`))
  const doSchema = (t: PgTable) => Object.values(getTableColumns(t)).map(c => ({ coluna: c.name, anulavel: !c.notNull })).sort((x, y) => x.coluna.localeCompare(y.coluna))
  assert.deepEqual(doSchema(schema.configuracaoTaxasLoja), await doBanco('configuracao_taxas_loja'))
  assert.deepEqual(doSchema(schema.precificacaoLoja), await doBanco('precificacao_loja'))
})
