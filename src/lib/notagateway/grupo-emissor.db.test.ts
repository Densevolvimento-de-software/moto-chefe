// Teste de banco: Postgres descartável, como src/lib/transferencia-grupos.db.test.ts.
// Grupo que emite a NF de saída (#552).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, nomeDeTeste, semearContaVazia, semearGrupo, semearLoja, semearSegundoCnpj } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/notagateway/grupo-emissor')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/notagateway/grupo-emissor')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

async function semearConta(tx: Tx, nome: string, ligada: boolean) {
  const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome })
  await linhas(tx, sql`update contas set transferencia_entre_grupos = ${ligada} where id = ${contaId}`)
  const grupo = async (sufixo: string) => {
    const g = await semearGrupo(tx, contaId, { prefixo: 'GE552', nome: nome + sufixo, cnpj: cnpjDeTeste() })
    return { ...g, cnpjId: await cnpjIdDoGrupo(tx, g.grupoId) }
  }
  return { contaId, g1: await grupo('1'), g2: await grupo('2') }
}

/** Grupo com 2 CNPJs: o 1º é o do cadastro; o 2º entra direto, e a loja dele leva o CNPJ no insert (o trigger só preenche com 1). */
async function grupoComDoisCnpjs(tx: Tx, contaId: string, nome: string) {
  const g = await semearGrupo(tx, contaId, { prefixo: 'GE552', nome, cnpj: cnpjDeTeste() })
  const cnpj1 = await cnpjIdDoGrupo(tx, g.grupoId)
  const cnpj2 = await semearSegundoCnpj(tx, g.grupoId)
  const loja2 = await semearLoja(tx, g.grupoId, nomeDeTeste('GE552', nome, 'Loja 2'), cnpj2)
  return { grupoId: g.grupoId, loja1: g.lojaId, loja2, cnpj1, cnpj2 }
}

/** Moto que entrou na loja `entrada` (com o CNPJ de entrada, se o grupo tiver 2) e está agora na loja `atual`. */
async function moto(tx: Tx, entradaLojaId: string, atualLojaId: string, cnpjEntradaId: string | null = null) {
  const [modelo] = await linhas(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max) values ('M', 'GE552', 'autopropelido', '1000', 'hub', '32') returning id`)
  const [m] = await linhas(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, cnpj_entrada_id)
    values (${'GE552' + Math.floor(Math.random() * 1e9)}, ${modelo.id}, ${entradaLojaId}, 'Preta', '1', ${cnpjEntradaId}) returning id`)
  await linhas(tx, sql`update motos set loja_id = ${atualLojaId} where id = ${m.id}`)
  return m.id as string
}

test('chave ligada: emite pelo grupo que comprou a moto, pelo CNPJ dele, com a razão social desse CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    await linhas(tx, sql`update cnpjs_grupo set razao_social = 'Razão do CNPJ de entrada' where id = ${a.g1.cnpjId}`)
    const m = await moto(tx, a.g1.lojaId, a.g2.lojaId)
    const e = await mod.grupoEmissorDaVenda(m, a.g2.lojaId, tx)
    assert.equal(e?.grupoId, a.g1.grupoId)
    assert.equal(e?.grupoDaLojaId, a.g2.grupoId)
    assert.equal(e?.outroCnpj, true)
    assert.equal(e?.razaoSocial, 'Razão do CNPJ de entrada')
    assert.equal(e?.cnpjGrupoId, a.g1.cnpjId)
    assert.equal(e?.cnpj, await cnpjDoId(tx, a.g1.cnpjId))
  })
})

test('chave desligada: emite pelo grupo da loja, como hoje', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', false)
    const m = await moto(tx, a.g1.lojaId, a.g2.lojaId)
    const e = await mod.grupoEmissorDaVenda(m, a.g2.lojaId, tx)
    assert.equal(e?.grupoId, a.g2.grupoId)
    assert.equal(e?.outroCnpj, false)
    assert.equal(e?.cnpjGrupoId, a.g2.cnpjId)
  })
})

test('moto vendida na loja onde entrou: mesmo grupo, sem outro CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    const m = await moto(tx, a.g1.lojaId, a.g1.lojaId)
    const e = await mod.grupoEmissorDaVenda(m, a.g1.lojaId, tx)
    assert.equal(e?.grupoId, a.g1.grupoId)
    assert.equal(e?.outroCnpj, false)
    assert.equal(e?.cnpjGrupoId, a.g1.cnpjId)
  })
})

test('grupo de entrada em outra Conta nunca emite: volta ao grupo da loja (A×B)', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    const b = await semearConta(tx, 'B', true)
    // Moto que entrou na Conta A e está numa loja da Conta B (ex.: grupo movido de Conta).
    // Com razão no CNPJ de A: se o emissor de B vazasse o CNPJ de A, a razão aparecia.
    await linhas(tx, sql`update cnpjs_grupo set razao_social = 'Razão Alheia do CNPJ de A' where id = ${a.g1.cnpjId}`)
    const m = await moto(tx, a.g1.lojaId, b.g1.lojaId)
    const e = await mod.grupoEmissorDaVenda(m, b.g1.lojaId, tx)
    assert.equal(e?.grupoId, b.g1.grupoId)
    assert.equal(e?.outroCnpj, false)
    assert.equal(e?.razaoSocial, null, 'a razão sai do CNPJ que emite, não do grupo')
    assert.equal(e?.cnpjGrupoId, b.g1.cnpjId)
  })
})

test('grupo de entrada movido para outra Conta depois: volta ao grupo da loja', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    const b = await semearConta(tx, 'B', true)
    const m = await moto(tx, a.g1.lojaId, a.g2.lojaId)
    await linhas(tx, sql`update grupos set conta_id = ${b.contaId} where id = ${a.g1.grupoId}`)
    const e = await mod.grupoEmissorDaVenda(m, a.g2.lojaId, tx)
    assert.equal(e?.grupoId, a.g2.grupoId)
  })
})

test('a chave da Conta B ligada não vale para venda da Conta A', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', false)
    await semearConta(tx, 'B', true)
    const m = await moto(tx, a.g1.lojaId, a.g2.lojaId)
    assert.equal((await mod.grupoEmissorDaVenda(m, a.g2.lojaId, tx))?.grupoId, a.g2.grupoId)
  })
})

test('grupo com 2 CNPJs: moto do 2º CNPJ vendida na loja do 1º sai pelo 2º, e é outro CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'D2a' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'D2a')
    const m = await moto(tx, g.loja2, g.loja1, g.cnpj2)
    const e = await mod.grupoEmissorDaVenda(m, g.loja1, tx)
    assert.equal(e?.grupoId, g.grupoId)
    assert.equal(e?.outroCnpj, true)
    assert.equal(e?.cnpjGrupoId, g.cnpj2)
    assert.equal(e?.cnpj, await cnpjDoId(tx, g.cnpj2))
  })
})

test('grupo com 2 CNPJs: moto do 1º CNPJ vendida na loja do 2º sai pelo 1º, e é outro CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'D2b' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'D2b')
    const m = await moto(tx, g.loja1, g.loja2, g.cnpj1)
    const e = await mod.grupoEmissorDaVenda(m, g.loja2, tx)
    assert.equal(e?.outroCnpj, true)
    assert.equal(e?.cnpjGrupoId, g.cnpj1)
  })
})

test('grupo com 2 CNPJs: lojas do mesmo CNPJ emitem pelo CNPJ comum, sem outro CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'D2c' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'D2c')
    const loja1b = await semearLoja(tx, g.grupoId, nomeDeTeste('GE552', 'D2c', 'Loja 1b'), g.cnpj1)
    const m = await moto(tx, g.loja1, loja1b, g.cnpj1)
    const e = await mod.grupoEmissorDaVenda(m, loja1b, tx)
    assert.equal(e?.cnpjGrupoId, g.cnpj1)
    assert.equal(e?.outroCnpj, false)
  })
})

test('chave desligada, moto de outro grupo: emite pelo CNPJ da loja, mesmo que não seja o 1º do grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', false)
    const g = await grupoComDoisCnpjs(tx, a.contaId, 'D2d')
    const m = await moto(tx, a.g1.lojaId, g.loja2)
    const e = await mod.grupoEmissorDaVenda(m, g.loja2, tx)
    assert.equal(e?.grupoId, g.grupoId)
    assert.equal(e?.cnpjGrupoId, g.cnpj2)
    assert.equal(e?.outroCnpj, false)
  })
})

test('chave ligada: moto de outro grupo com 2 CNPJs emite pelo CNPJ que comprou a moto', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    const g = await grupoComDoisCnpjs(tx, a.contaId, 'D2e')
    const m = await moto(tx, g.loja2, a.g2.lojaId, g.cnpj2)
    const e = await mod.grupoEmissorDaVenda(m, a.g2.lojaId, tx)
    assert.equal(e?.grupoId, g.grupoId)
    assert.equal(e?.cnpjGrupoId, g.cnpj2)
    assert.equal(e?.outroCnpj, true)
  })
})

test('moto do 2º CNPJ de um grupo da Conta A, vendida na Conta B: sai pelo CNPJ da loja da B', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    const b = await semearConta(tx, 'B', true)
    const g = await grupoComDoisCnpjs(tx, a.contaId, 'D2f')
    const m = await moto(tx, g.loja2, b.g1.lojaId, g.cnpj2)
    const e = await mod.grupoEmissorDaVenda(m, b.g1.lojaId, tx)
    assert.equal(e?.grupoId, b.g1.grupoId)
    assert.equal(e?.cnpjGrupoId, b.g1.cnpjId)
    assert.notEqual(e?.cnpjGrupoId, g.cnpj2)
  })
})

test('moto sem CNPJ de entrada em grupo de 2 CNPJs: o banco recusa a gravação (NOT NULL)', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'D2g' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'D2g')
    await assert.rejects(tx.transaction(sp => moto(sp, g.loja2, g.loja2)),
      (e: unknown) => (e as { cause?: { code?: string } }).cause?.code === '23502')
  })
})

test('faltas para emitir: A1 vencido, sem empresa na Nota Gateway e sem regra fiscal, nessa ordem', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'A', true)
    const tresFaltas = ['sem certificado A1 válido', 'sem empresa na Nota Gateway', 'sem regra fiscal']
    assert.deepEqual(await mod.faltasParaEmitir(a.g1.grupoId, a.g1.cnpjId, tx), tresFaltas)
    await linhas(tx, sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${a.g1.grupoId}, 'x', 'x', '0', 'T', 'MG', now() - interval '1 day')`)
    await linhas(tx, sql`insert into notagateway_config (grupo_id, token) values (${a.g1.grupoId}, 'x')`)
    assert.deepEqual(await mod.faltasParaEmitir(a.g1.grupoId, a.g1.cnpjId, tx), tresFaltas)
    await linhas(tx, sql`update certificados_digitais set valido_ate = now() + interval '30 days' where grupo_id = ${a.g1.grupoId}`)
    await linhas(tx, sql`update notagateway_config set empresa_id = 'e' where grupo_id = ${a.g1.grupoId}`)
    assert.deepEqual(await mod.faltasParaEmitir(a.g1.grupoId, a.g1.cnpjId, tx), ['sem regra fiscal'])
    await linhas(tx, sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
      cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
      values (${a.g1.grupoId}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)
    assert.deepEqual(await mod.faltasParaEmitir(a.g1.grupoId, a.g1.cnpjId, tx), [])
    assert.deepEqual(await mod.faltasParaEmitir(a.g2.grupoId, a.g2.cnpjId, tx), tresFaltas, 'o pronto de um grupo não vale para outro')
  })
})

test('faltas do CNPJ emissor: a regra e a config do 1º CNPJ do grupo não valem para o 2º', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'FA' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'FA')
    await linhas(tx, sql`insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${g.grupoId}, ${g.cnpj1}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
    await linhas(tx, sql`insert into notagateway_config (grupo_id, token, empresa_id, cnpj_grupo_id)
      values (${g.grupoId}, 'x', 'e', ${g.cnpj1})`)
    await linhas(tx, sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
      cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
      values (${g.grupoId}, ${g.cnpj1}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)
    assert.deepEqual(await mod.faltasParaEmitir(g.grupoId, g.cnpj1, tx), [])
    assert.deepEqual(await mod.faltasParaEmitir(g.grupoId, g.cnpj2, tx), ['sem certificado A1 válido', 'sem empresa na Nota Gateway', 'sem regra fiscal'])
  })
})

test('pronto para emitir: o A1 do 1º CNPJ não conta para o 2º, mesmo com config e regra do 2º', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'PP' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'PP')
    await linhas(tx, sql`insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${g.grupoId}, ${g.cnpj1}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
    await linhas(tx, sql`insert into notagateway_config (grupo_id, token, empresa_id, cnpj_grupo_id)
      values (${g.grupoId}, 'x', 'e', ${g.cnpj2})`)
    await linhas(tx, sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
      cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
      values (${g.grupoId}, ${g.cnpj2}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)
    assert.deepEqual(await mod.faltasParaEmitir(g.grupoId, g.cnpj2, tx), ['sem certificado A1 válido'])
    await linhas(tx, sql`update certificados_digitais set cnpj_grupo_id = ${g.cnpj2} where grupo_id = ${g.grupoId}`)
    assert.deepEqual(await mod.faltasParaEmitir(g.grupoId, g.cnpj2, tx), [])
  })
})

test('faltas para emitir: a regra fiscal de outra Conta não torna pronto o CNPJ desta Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const pronta = await semearConta(tx, 'PA', true)
    await linhas(tx, sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${pronta.g1.grupoId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
    await linhas(tx, sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${pronta.g1.grupoId}, 'x', 'e')`)
    await linhas(tx, sql`insert into regras_fiscais_saida (grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
      cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
      values (${pronta.g1.grupoId}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)
    const outra = await semearConta(tx, 'PB', true)
    await linhas(tx, sql`insert into certificados_digitais (grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${outra.g1.grupoId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
    await linhas(tx, sql`insert into notagateway_config (grupo_id, token, empresa_id) values (${outra.g1.grupoId}, 'x', 'e')`)
    assert.deepEqual(await mod.faltasParaEmitir(pronta.g1.grupoId, pronta.g1.cnpjId, tx), [])
    assert.deepEqual(await mod.faltasParaEmitir(outra.g1.grupoId, outra.g1.cnpjId, tx), ['sem regra fiscal'])
  })
})

const REGRA_SQL = (grupoId: string, cnpjId: string) => sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
  cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
  values (${grupoId}, ${cnpjId}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`

/** A1 válido, empresa na Nota Gateway e regra fiscal: o CNPJ fica pronto para emitir. */
async function deixarPronto(tx: Tx, grupoId: string, cnpjId: string) {
  await linhas(tx, sql`insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${grupoId}, ${cnpjId}, 'x', 'x', '0', 'T', 'MG', now() + interval '30 days')`)
  await linhas(tx, sql`insert into notagateway_config (grupo_id, token, empresa_id, cnpj_grupo_id) values (${grupoId}, 'x', 'e', ${cnpjId})`)
  await linhas(tx, REGRA_SQL(grupoId, cnpjId))
}

test('regra sem classificação do IBS/CBS válida (nula, em branco ou fora do formato): falta só a classificação; com 6 números, o CNPJ fica pronto', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'CL', true)
    await deixarPronto(tx, a.g1.grupoId, a.g1.cnpjId)
    const SEM_CLASSIFICACAO = ['sem classificação tributária do IBS/CBS na regra fiscal']
    const casos: [string | null, string[]][] = [[null, SEM_CLASSIFICACAO], ['', SEM_CLASSIFICACAO], ['   ', SEM_CLASSIFICACAO], ['00001', SEM_CLASSIFICACAO], ['000001', []]]
    for (const [valor, esperado] of casos) {
      await linhas(tx, sql`update regras_fiscais_saida set class_trib_ibscbs = ${valor} where grupo_id = ${a.g1.grupoId}`)
      assert.deepEqual(await mod.faltasParaEmitir(a.g1.grupoId, a.g1.cnpjId, tx), esperado, JSON.stringify(valor))
      const [estado] = await mod.estadosDosCnpjsParaEmitir([{ grupoId: a.g1.grupoId, cnpjGrupoId: a.g1.cnpjId }], tx)
      assert.equal(mod.faltasDe(estado).length, esperado.length, `em lote: ${JSON.stringify(valor)}`)
    }
  })
})

test('a regra completa de outra Conta não deixa pronto o CNPJ desta, que tem a regra sem classificação', async () => {
  await emTransacaoDesfeita(async tx => {
    const completa = await semearConta(tx, 'CLB', true)
    await deixarPronto(tx, completa.g1.grupoId, completa.g1.cnpjId)
    const incompleta = await semearConta(tx, 'CLA', true)
    await deixarPronto(tx, incompleta.g1.grupoId, incompleta.g1.cnpjId)
    await linhas(tx, sql`update regras_fiscais_saida set class_trib_ibscbs = null where grupo_id = ${incompleta.g1.grupoId}`)
    assert.deepEqual(await mod.faltasParaEmitir(completa.g1.grupoId, completa.g1.cnpjId, tx), [])
    assert.deepEqual(await mod.faltasParaEmitir(incompleta.g1.grupoId, incompleta.g1.cnpjId, tx), ['sem classificação tributária do IBS/CBS na regra fiscal'])
  })
})

test('S13: cada CNPJ do grupo com o seu A1: o A1 vencido do 2º CNPJ deixa só ele sem emitir, e o 1º segue pronto', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'S13' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'S13')
    for (const cnpj of [g.cnpj1, g.cnpj2]) {
      await linhas(tx, sql`insert into notagateway_config (grupo_id, token, empresa_id, cnpj_grupo_id) values (${g.grupoId}, 'x', 'e', ${cnpj})`)
      await linhas(tx, REGRA_SQL(g.grupoId, cnpj))
    }
    await linhas(tx, sql`insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
      values (${g.grupoId}, ${g.cnpj1}, 'x', 'x', '0', 'A', 'MG', now() + interval '30 days'),
             (${g.grupoId}, ${g.cnpj2}, 'x', 'x', '0', 'B', 'MG', now() - interval '1 day')`)
    assert.deepEqual(await mod.faltasParaEmitir(g.grupoId, g.cnpj1, tx), [])
    assert.deepEqual(await mod.faltasParaEmitir(g.grupoId, g.cnpj2, tx), ['sem certificado A1 válido'])
    const estados = await mod.estadosDosCnpjsParaEmitir([{ grupoId: g.grupoId, cnpjGrupoId: g.cnpj2 }, { grupoId: g.grupoId, cnpjGrupoId: g.cnpj1 }], tx)
    assert.deepEqual(estados.map(e => ({ titular: e.a1?.titular, valido: e.a1?.valido })), [{ titular: 'B', valido: false }, { titular: 'A', valido: true }])
  })
})

test('estados em lote: um por par, na ordem dos pares, e o CNPJ sem nada também tem o seu', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { prefixo: 'GE552', nome: 'LT' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'LT')
    await deixarPronto(tx, g.grupoId, g.cnpj1)
    const pares = [{ grupoId: g.grupoId, cnpjGrupoId: g.cnpj2 }, { grupoId: g.grupoId, cnpjGrupoId: g.cnpj1 }]
    const estados = await mod.estadosDosCnpjsParaEmitir(pares, tx)
    assert.equal(estados.length, 2)
    assert.deepEqual(estados[0], { a1: null, empresa: false, regra: false, classificacaoIbsCbs: false }, 'o 2º CNPJ não tem A1, empresa nem regra, e mesmo assim volta')
    assert.equal(estados[1].a1?.valido, true)
    assert.equal(estados[1].empresa, true)
    assert.equal(estados[1].regra, true)
    assert.equal(estados[1].classificacaoIbsCbs, true)
    // O lote e a versão de um CNPJ só concordam, par a par.
    assert.deepEqual(estados, [await mod.estadoDoCnpjParaEmitir(g.grupoId, g.cnpj2, tx), await mod.estadoDoCnpjParaEmitir(g.grupoId, g.cnpj1, tx)])
    assert.deepEqual(await mod.estadosDosCnpjsParaEmitir([], tx), [])
  })
})

test('estados em lote: o CNPJ de uma Conta com o grupo de outra não herda config, regra nem A1 de nenhum dos dois', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearConta(tx, 'LA', true)
    const b = await semearConta(tx, 'LB', true)
    await deixarPronto(tx, a.g1.grupoId, a.g1.cnpjId)
    await deixarPronto(tx, b.g1.grupoId, b.g1.cnpjId)
    const vazio = { a1: null, empresa: false, regra: false, classificacaoIbsCbs: false }
    assert.deepEqual(await mod.estadosDosCnpjsParaEmitir([
      { grupoId: a.g1.grupoId, cnpjGrupoId: b.g1.cnpjId },
      { grupoId: b.g1.grupoId, cnpjGrupoId: a.g1.cnpjId },
    ], tx), [vazio, vazio])
  })
})
