// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local -- --manter`, depois `DATABASE_URL=<url> TEST_DATABASE_URL=<url> npm run test:db`.
// CNPJ do grupo nas 7 tabelas fiscais (#628) e nas notas recebidas e no estado de leitura da SEFAZ (#629): preenchimento
// na inserção, trava da FK composta e exclusão de grupo.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, type Executor, idDoInsert, nomeDeTeste, recusado, semearContaBase, semearContaVazia, semearGrupo, semearSegundoCnpj } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']

before(async () => {
  ;({ db } = await import('@/lib/db'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'CE628'

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// Sem o argumento, a coluna nem entra no insert: quem preenche é o trigger. Com ele, quem confere é a FK composta.
function cnpjOpcional(cnpjGrupoId?: string) {
  return cnpjGrupoId === undefined
    ? { colunas: sql``, valores: sql`` }
    : { colunas: sql`, cnpj_grupo_id`, valores: sql`, ${cnpjGrupoId}` }
}

const nota = (tx: Executor, grupoId: string, cnpjDaOrigem?: string) =>
  idDoInsert(tx, sql`insert into notas_fiscais_saida (venda_numero, grupo_id, id_externo, ambiente, payload, cnpj_grupo_id)
    values (1, ${grupoId}, ${`ce628-${randomUUID()}`}, 'Homologacao', '{}'::jsonb, ${cnpjDaOrigem ?? null}) returning id`)

type Semeador = {
  tabela: string
  inserir: (tx: Executor, grupoId: string, cnpjGrupoId?: string, cnpjDaOrigem?: string) => Promise<unknown>
}

const SEMEADORES: Semeador[] = [
  {
    tabela: 'notagateway_config',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into notagateway_config (grupo_id, token${cn.colunas}) values (${g}, 'token-sintetico'${cn.valores})`)
    },
  },
  {
    tabela: 'regras_fiscais_saida',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
        cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins${cn.colunas})
        values (${g}, 'Venda', '5102', '00', '6102', '00', '49', '49'${cn.valores})`)
    },
  },
  {
    tabela: 'certificados_digitais',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate${cn.colunas})
        values (${g}, 'sintetico', 'sintetico', '0', 'Titular', 'MG', now() + interval '30 days'${cn.valores})`)
    },
  },
  {
    tabela: 'notas_fiscais_saida',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into notas_fiscais_saida (venda_numero, grupo_id, id_externo, ambiente, payload${cn.colunas})
        values (1, ${g}, ${`ce628-${randomUUID()}`}, 'Homologacao', '{}'::jsonb${cn.valores})`)
    },
  },
  {
    tabela: 'notas_fiscais_devolucao',
    inserir: async (tx, g, c, cnpjDaOrigem) => {
      const cn = cnpjOpcional(c)
      const origem = await nota(tx, g, cnpjDaOrigem)
      return tx.execute(sql`insert into notas_fiscais_devolucao (nota_original_id, grupo_id, venda_numero, cliente_nome, id_externo, ambiente, status, motivo, payload${cn.colunas})
        values (${origem}, ${g}, 1, 'Cliente', ${`ce628-${randomUUID()}`}, 'Homologacao', 'Autorizada', 'devolução do cliente', '{}'::jsonb${cn.valores})`)
    },
  },
  {
    tabela: 'notas_fiscais_saida_cartas',
    inserir: async (tx, g, c, cnpjDaOrigem) => {
      const cn = cnpjOpcional(c)
      const origem = await nota(tx, g, cnpjDaOrigem)
      return tx.execute(sql`insert into notas_fiscais_saida_cartas (nota_id, grupo_id, id_externo, ambiente, numero, correcao${cn.colunas})
        values (${origem}, ${g}, ${`ce628-${randomUUID()}`}, 'Homologacao', 1, 'O modelo correto da moto é XYZ-2000.'${cn.valores})`)
    },
  },
  {
    tabela: 'notas_fiscais_saida_inutilizacoes',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into notas_fiscais_saida_inutilizacoes (grupo_id, id_externo, ambiente, serie, numero_inicial, numero_final, justificativa${cn.colunas})
        values (${g}, ${`ce628-${randomUUID()}`}, 'Homologacao', '1', 30, 30, 'Teste de banco sintético do CNPJ do grupo'${cn.valores})`)
    },
  },
  {
    tabela: 'nfe_recebidas',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into nfe_recebidas (grupo_id, chave, nsu, emitente_cnpj, emitente_nome, data_emissao${cn.colunas})
        values (${g}, ${`ce629-${randomUUID()}`}, '1', '11111111000191', 'Fornecedor', now()${cn.valores})`)
    },
  },
  {
    tabela: 'nfe_dfe_sync',
    inserir: (tx, g, c) => {
      const cn = cnpjOpcional(c)
      return tx.execute(sql`insert into nfe_dfe_sync (grupo_id${cn.colunas}) values (${g}${cn.valores})`)
    },
  },
]

const cnpjsNaTabela = async (tx: Executor, tabela: string, grupoId: string) =>
  ((await tx.execute(sql`select distinct cnpj_grupo_id from ${sql.raw(tabela)} where grupo_id = ${grupoId}`)) as unknown as
    { rows: { cnpj_grupo_id: string | null }[] }).rows.map(r => r.cnpj_grupo_id)

async function cnpjsDasTabelas(tx: Executor, grupoId: string) {
  const achado: Record<string, (string | null)[]> = {}
  for (const s of SEMEADORES) achado[s.tabela] = await cnpjsNaTabela(tx, s.tabela, grupoId)
  return achado
}

test(`insert sem cnpj_grupo_id em grupo de 1 CNPJ: nas ${SEMEADORES.length} tabelas, a linha recebe o CNPJ do grupo`, () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Um CNPJ', cnpj: cnpjDeTeste() })
  const cnpj = await cnpjIdDoGrupo(tx, base.grupoId)
  for (const s of SEMEADORES) await s.inserir(tx, base.grupoId)
  assert.deepEqual(await cnpjsDasTabelas(tx, base.grupoId), Object.fromEntries(SEMEADORES.map(s => [s.tabela, [cnpj]])))
}))

test(`em grupo de 2 CNPJs, as ${SEMEADORES.length} tabelas exigem o CNPJ: o insert sem ele é recusado`, () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Dois CNPJs', cnpj: cnpjDeTeste() })
  const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
  await semearSegundoCnpj(tx, base.grupoId)
  for (const s of SEMEADORES) {
    await assert.rejects(tx.transaction(sp => s.inserir(sp, base.grupoId, undefined, cnpjA)), (e: unknown) => {
      const causa = (e as { cause?: { code?: string; table?: string; column?: string } }).cause
      return causa?.code === '23502' && causa.table === s.tabela && causa.column === 'cnpj_grupo_id'
    }, s.tabela)
    assert.deepEqual(await cnpjsNaTabela(tx, s.tabela, base.grupoId), [], s.tabela)
  }
}))

// Trava do #628 (sai no PR18, junto com a troca da PK/unique para o CNPJ): o SQL que o código anterior à etapa A usa para
// gravar regra e A1 (`insert ... on conflict (grupo_id) do update`, sem CNPJ) segue valendo em grupo de 1 CNPJ, com a coluna
// obrigatória e a chave única por grupo. Prova esse SQL, não o módulo antigo; com a chave única já por CNPJ ele dá 42P10 e
// este teste fica vermelho.
test('o upsert do código anterior (sem CNPJ, on conflict (grupo_id)) grava a regra e o A1 duas vezes em grupo de 1 CNPJ', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Upsert anterior', cnpj: cnpjDeTeste() })
  const cnpj = await cnpjIdDoGrupo(tx, base.grupoId)
  for (const rotulo of ['primeira', 'segunda']) {
    await tx.execute(sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
      cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins)
      values (${base.grupoId}, ${`Venda ${rotulo}`}, '5102', '00', '6102', '00', '49', '49')
      on conflict (grupo_id) do update set natureza_operacao = excluded.natureza_operacao`)
    await tx.execute(sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${base.grupoId}, 'sintetico', 'sintetico', '0', ${`Titular ${rotulo}`}, 'MG', now() + interval '30 days')
      on conflict (grupo_id) do update set titular = excluded.titular`)
  }
  const linhas = async (tabela: string, coluna: string) =>
    ((await tx.execute(sql`select cnpj_grupo_id, ${sql.raw(coluna)} as valor from ${sql.raw(tabela)} where grupo_id = ${base.grupoId}`)) as unknown as
      { rows: { cnpj_grupo_id: string; valor: string }[] }).rows
  assert.deepEqual(await linhas('regras_fiscais_saida', 'natureza_operacao'), [{ cnpj_grupo_id: cnpj, valor: 'Venda segunda' }])
  assert.deepEqual(await linhas('certificados_digitais', 'titular'), [{ cnpj_grupo_id: cnpj, valor: 'Titular segunda' }])
}))

// Trava do #629 (sai no PR5, junto com a troca da PK de nfe_dfe_sync para o CNPJ): o SQL que o Radar anterior ao CNPJ usa para a
// janela (`reivindicarJanela`, `on conflict (grupo_id)`) e para a nota (`on conflict (grupo_id, chave)`), sem CNPJ, segue valendo em
// grupo de 1 CNPJ, com a coluna obrigatória e as chaves únicas por grupo. Prova esse SQL, não o módulo antigo; com a PK já por CNPJ
// a janela dá 42P10 e este teste fica vermelho.
test('o SQL do Radar anterior (janela e nota, sem CNPJ, on conflict) roda duas vezes em grupo de 1 CNPJ e o CNPJ vem do gatilho', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Radar anterior', cnpj: cnpjDeTeste() })
  const cnpj = await cnpjIdDoGrupo(tx, base.grupoId)
  const chave = `ce629-${randomUUID()}`
  // 2 horas entre as duas: a 2ª já passou da trava de 1 hora que a 1ª gravou, então o upsert condicional atualiza a linha.
  for (const [rotulo, agora] of [['primeira', '2026-12-01T12:00:00Z'], ['segunda', '2026-12-01T14:00:00Z']]) {
    const janela = (await tx.execute(sql`
      INSERT INTO nfe_dfe_sync (grupo_id, proxima_consulta_em)
      VALUES (${base.grupoId}, ${agora}::timestamptz + interval '1 hour')
      ON CONFLICT (grupo_id) DO UPDATE SET proxima_consulta_em = ${agora}::timestamptz + interval '1 hour'
        WHERE nfe_dfe_sync.proxima_consulta_em IS NULL
           OR nfe_dfe_sync.proxima_consulta_em <= ${agora}::timestamptz
      RETURNING ult_nsu, max_nsu`)) as unknown as { rows: unknown[] }
    assert.equal(janela.rows.length, 1, `janela ${rotulo}`)
    await tx.execute(sql`insert into nfe_recebidas (grupo_id, chave, nsu, emitente_cnpj, emitente_nome, data_emissao, situacao)
      values (${base.grupoId}, ${chave}, '1', '11111111000191', ${`Fornecedor ${rotulo}`}, now(), 'resumo')
      on conflict (grupo_id, chave) do update set emitente_nome = excluded.emitente_nome`)
  }
  const linhas = async (tabela: string, coluna: string) =>
    ((await tx.execute(sql`select cnpj_grupo_id, ${sql.raw(coluna)} as valor from ${sql.raw(tabela)} where grupo_id = ${base.grupoId}`)) as unknown as
      { rows: { cnpj_grupo_id: string; valor: string }[] }).rows
  assert.deepEqual(await linhas('nfe_dfe_sync', 'ult_nsu'), [{ cnpj_grupo_id: cnpj, valor: '0' }])
  assert.deepEqual(await linhas('nfe_recebidas', 'emitente_nome'), [{ cnpj_grupo_id: cnpj, valor: 'Fornecedor segunda' }])
}))

test('a configuração aceita dois CNPJs do mesmo grupo e recusa repetir o CNPJ', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Configuração por CNPJ', cnpj: cnpjDeTeste() })
  const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
  const cnpjB = await semearSegundoCnpj(tx, base.grupoId)
  await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id)
    values (${base.grupoId}, ${cnpjA}), (${base.grupoId}, ${cnpjB})`)
  await recusado(tx, sp => sp.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id) values (${base.grupoId}, ${cnpjA})`),
    { codigo: '23505', constraint: 'notagateway_config_pkey' })
  assert.deepEqual(new Set(await cnpjsNaTabela(tx, 'notagateway_config', base.grupoId)), new Set([cnpjA, cnpjB]))
}))

test(`linha com CNPJ de outro grupo da mesma Conta ou de outra Conta é recusada nas ${SEMEADORES.length} tabelas pela FK composta`, () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Alheio', cnpj: cnpjDeTeste() })
  const outro = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Outro', cnpj: cnpjDeTeste() })
  const outraConta = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Outra Conta', cnpj: cnpjDeTeste() })
  for (const grupoAlheio of [outro.grupoId, outraConta.grupoId]) {
    const cnpjAlheio = await cnpjIdDoGrupo(tx, grupoAlheio)
    for (const s of SEMEADORES) {
      await recusado(tx, sp => s.inserir(sp, base.grupoId, cnpjAlheio), { codigo: '23503', constraint: `${s.tabela}_cnpj_grupo_fkey` })
    }
  }
}))

const linhasDoGrupo = async (tx: Executor, tabela: string, grupoId: string) =>
  Number(((await tx.execute(sql`select count(*)::int as n from ${sql.raw(tabela)} where grupo_id = ${grupoId}`)) as unknown as
    { rows: { n: number }[] }).rows[0].n)

test('excluir grupo sem loja, só com configuração, regra, A1, nota recebida e leitura da SEFAZ: o delete passa e as 5 linhas somem', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'Apagar' })
  const grupoId = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${nomeDeTeste(PREFIXO, 'Apagar')}, ${cnpjDeTeste()}, ${contaId}) returning id`)
  const tabelas = ['notagateway_config', 'regras_fiscais_saida', 'certificados_digitais', 'nfe_recebidas', 'nfe_dfe_sync']
  for (const s of SEMEADORES.filter(s => tabelas.includes(s.tabela))) await s.inserir(tx, grupoId)
  for (const tabela of tabelas) assert.equal(await linhasDoGrupo(tx, tabela, grupoId), 1, tabela)
  await tx.execute(sql`delete from grupos where id = ${grupoId}`)
  for (const tabela of tabelas) assert.equal(await linhasDoGrupo(tx, tabela, grupoId), 0, tabela)
}))

test('excluir a linha de cnpjs_grupo que tem NF ligada é recusado pela FK da NF, e a NF continua', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Com NF', cnpj: cnpjDeTeste() })
  const segundo = await semearSegundoCnpj(tx, base.grupoId)
  await tx.execute(sql`insert into notas_fiscais_saida (venda_numero, grupo_id, id_externo, ambiente, payload, cnpj_grupo_id)
    values (1, ${base.grupoId}, ${`ce628-${randomUUID()}`}, 'Homologacao', '{}'::jsonb, ${segundo})`)
  await recusado(tx, sp => sp.execute(sql`delete from cnpjs_grupo where id = ${segundo}`),
    { codigo: '23503', constraint: 'notas_fiscais_saida_cnpj_grupo_fkey' })
  assert.equal(await linhasDoGrupo(tx, 'notas_fiscais_saida', base.grupoId), 1)
}))
