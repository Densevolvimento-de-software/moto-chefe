// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local`. Cada caso grava numa transação desfeita no fim.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjIdDoGrupo, semearContaBase, semearGrupo, semearSegundoCnpj } from '@/test/semear-conta'
import { FRASE_CNPJ_NAO_ENCONTRADO } from '@/lib/grupo-cnpj'
import type { RegraPayload } from '@/lib/notagateway/regra-fiscal'
import { ngFalsa } from '@/test/ng-falsa'
import { FRASE_REGIME_NORMAL, FRASE_REGIME_SIMPLES } from '@/lib/notagateway/avisos-cadastro'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
// Token da Nota Gateway vem da variável (#628 PR3); valor de teste, nunca o real. `=`, não `??=`: o shell pode trazer o real.
process.env.NOTAGATEWAY_TOKEN = 'token-de-teste-nao-real'

type Db = typeof import('@/lib/db')
let db: Db['db']
let mod: typeof import('@/lib/notagateway/regra-fiscal')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/notagateway/regra-fiscal')
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]

// Uma falha dentro de `fn` sai como ela mesma, não como "esperava Desfazer".
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  let falha: { erro: unknown } | null = null
  await db.transaction(async tx => {
    try { await fn(tx) } catch (e) { falha = { erro: e } }
    throw new Desfazer()
  }).catch((e: unknown) => { if (!(e instanceof Desfazer)) throw e })
  if (falha) throw (falha as { erro: unknown }).erro
}

const admin = { papel: 'admin_geral', lojaId: null, contaId: null }
const semNg = ngFalsa({}).deps
const EMPRESA_NG = '11111111-2222-4333-8444-555555555555'

/** Credencial gravada no CNPJ com a empresa conferida, como o salvar da credencial deixa. */
async function gravarCredencial(tx: Tx, grupoId: string, cnpjGrupoId: string) {
  await tx.execute(sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, empresa_id, ambiente) values (${grupoId}, ${cnpjGrupoId}, ${EMPRESA_NG}, 'Producao')`)
}

function regraDe(grupoId: string, extra: Partial<RegraPayload> = {}): RegraPayload {
  return {
    grupoId, naturezaOperacao: 'Venda', cfopInterno: '5102', cstIcmsInterno: '00',
    cfopInterestadual: '6102', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12',
    cstPis: '01', aliquotaPis: '1.65', cstCofins: '01', aliquotaCofins: '7.6',
    cstIpi: '', cstIbsCbs: '', classTribIbsCbs: '000001', crt: 3, origemFixa: '', ibptFederal: '', ibptEstadual: '',
    ...extra,
  }
}

/** Linha que já estava no banco antes do pedido, com o CNPJ dela; nulo só em grupo de 1 CNPJ, onde o gatilho preenche. */
async function gravarLinha(tx: Tx, grupoId: string, cnpjGrupoId: string | null, natureza: string) {
  await tx.execute(sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins)
    values (${grupoId}, ${cnpjGrupoId}, ${natureza}, '5102', '00', '6102', '00', '49', '49')`)
}

async function linhaDaRegra(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select cnpj_grupo_id, natureza_operacao from regras_fiscais_saida where grupo_id = ${grupoId}`)) as unknown as {
    rows: { cnpj_grupo_id: string | null; natureza_operacao: string }[]
  }
  return r.rows[0] ?? null
}

async function contarRegras(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select count(*)::int as n from regras_fiscais_saida where grupo_id = ${grupoId}`)) as unknown as { rows: { n: number }[] }
  return r.rows[0].n
}

/** Grupo com 1 CNPJ, e depois o 2º (o 1º id tem de ser lido antes, como em cnpjIdDoGrupo). */
async function grupoDeDoisCnpjs(tx: Tx, nome: string) {
  const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome, cnpj: cnpjDeTeste() })
  const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
  const cnpjB = await semearSegundoCnpj(tx, base.grupoId)
  return { ...base, cnpjA, cnpjB }
}

test('grupo de 2 CNPJs: a regra gravada com o CNPJ escolhido fica nesse CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await grupoDeDoisCnpjs(tx, 'Escolhido')
    const r = await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjB }), semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.equal((await linhaDaRegra(tx, g.grupoId))?.cnpj_grupo_id, g.cnpjB)
  })
})

test('grupo de 2 CNPJs: a regra do 2º CNPJ grava e a do 1º fica como estava', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await grupoDeDoisCnpjs(tx, 'OutroCnpj')
    await gravarLinha(tx, g.grupoId, g.cnpjA, 'Venda de A')
    const r = await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjB, naturezaOperacao: 'Venda de B' }), semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(await regrasDoGrupo(tx, g.grupoId), [
      { cnpj_grupo_id: g.cnpjA, natureza_operacao: 'Venda de A' },
      { cnpj_grupo_id: g.cnpjB, natureza_operacao: 'Venda de B' },
    ])
  })
})

/** Regras do grupo, uma por CNPJ, em ordem fixa de natureza. */
async function regrasDoGrupo(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select cnpj_grupo_id, natureza_operacao from regras_fiscais_saida
    where grupo_id = ${grupoId} order by natureza_operacao`)) as unknown as { rows: { cnpj_grupo_id: string; natureza_operacao: string }[] }
  return r.rows
}

test('regravar a regra do 2º CNPJ atualiza só a dele: o grupo segue com 2 linhas e a do 1º não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await grupoDeDoisCnpjs(tx, 'RegravaB')
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjA, naturezaOperacao: 'Venda de A' }), semNg, tx), { ok: true })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjB, naturezaOperacao: 'Venda de B' }), semNg, tx), { ok: true })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjB, naturezaOperacao: 'Venda de B regravada' }), semNg, tx), { ok: true })
    assert.deepEqual(await regrasDoGrupo(tx, g.grupoId), [
      { cnpj_grupo_id: g.cnpjA, natureza_operacao: 'Venda de A' },
      { cnpj_grupo_id: g.cnpjB, natureza_operacao: 'Venda de B regravada' },
    ])
  })
})

test('grupo de 2 CNPJs sem CNPJ no pedido: recusa pedindo a escolha e não grava nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await grupoDeDoisCnpjs(tx, 'SemEscolha')
    const r = await mod.salvarRegraFiscal(admin, regraDe(g.grupoId), semNg, tx)
    assert.deepEqual(r, { ok: false, erro: mod.FRASE_REGRA_ESCOLHER_CNPJ })
    assert.equal(await contarRegras(tx, g.grupoId), 0)
  })
})

test('grupo de 2 CNPJs com a credencial só no outro CNPJ: a regra é gravada sem consultar a NG', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await grupoDeDoisCnpjs(tx, 'SoNoOutro')
    await gravarCredencial(tx, g.grupoId, g.cnpjB)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjA }), ng.deps, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(ng.chamadas, [])
    assert.equal((await linhaDaRegra(tx, g.grupoId))?.cnpj_grupo_id, g.cnpjA)
  })
})

test('grupo de 1 CNPJ sem CNPJ no pedido: grava a regra no único CNPJ do grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Unico', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId), semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.equal((await linhaDaRegra(tx, base.grupoId))?.cnpj_grupo_id, cnpjA)
  })
})

test('grupo de 1 CNPJ com regra já gravada: salvar de novo, sem CNPJ no pedido, troca os valores e mantém o CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Regravar', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    await gravarLinha(tx, base.grupoId, null, 'Venda antiga')
    assert.deepEqual(await linhaDaRegra(tx, base.grupoId), { cnpj_grupo_id: cnpjA, natureza_operacao: 'Venda antiga' })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { naturezaOperacao: 'Venda editada' }), semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(await linhaDaRegra(tx, base.grupoId), { cnpj_grupo_id: cnpjA, natureza_operacao: 'Venda editada' })
    assert.equal(await contarRegras(tx, base.grupoId), 1)
  })
})

test('CNPJ de outra Conta: recusa com a frase de CNPJ não encontrado e não muda a regra de nenhum grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'X', cnpj: cnpjDeTeste() })
    const cnpjX = await cnpjIdDoGrupo(tx, x.grupoId)
    const y = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Y', cnpj: cnpjDeTeste() })
    const cnpjY = await cnpjIdDoGrupo(tx, y.grupoId)
    await gravarLinha(tx, x.grupoId, cnpjX, 'Venda de X')
    await gravarLinha(tx, y.grupoId, cnpjY, 'Venda de Y')
    await gravarCredencial(tx, y.grupoId, cnpjY)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(admin, regraDe(x.grupoId, { cnpjGrupoId: cnpjY, naturezaOperacao: 'Venda invasora' }), ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO })
    assert.deepEqual(ng.chamadas, [])
    assert.deepEqual(await linhaDaRegra(tx, x.grupoId), { cnpj_grupo_id: cnpjX, natureza_operacao: 'Venda de X' })
    assert.deepEqual(await linhaDaRegra(tx, y.grupoId), { cnpj_grupo_id: cnpjY, natureza_operacao: 'Venda de Y' })
  })
})

test('CNPJ de outra Conta, CNPJ inexistente e id que não é uuid: a mesma frase, e a regra do grupo não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Mesma', cnpj: cnpjDeTeste() })
    const cnpjX = await cnpjIdDoGrupo(tx, x.grupoId)
    const y = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'MesmaY', cnpj: cnpjDeTeste() })
    const cnpjY = await cnpjIdDoGrupo(tx, y.grupoId)
    await gravarLinha(tx, x.grupoId, cnpjX, 'Venda de X')
    await gravarCredencial(tx, y.grupoId, cnpjY)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    for (const cnpjGrupoId of [cnpjY, randomUUID(), 'nao-e-uuid']) {
      const r = await mod.salvarRegraFiscal(admin, regraDe(x.grupoId, { cnpjGrupoId, naturezaOperacao: 'Venda invasora' }), ng.deps, tx)
      assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO }, cnpjGrupoId)
    }
    assert.deepEqual(ng.chamadas, [])
    assert.deepEqual(await linhaDaRegra(tx, x.grupoId), { cnpj_grupo_id: cnpjX, natureza_operacao: 'Venda de X' })
  })
})

test('CNPJ de outro grupo da mesma Conta: recusa com a frase de CNPJ não encontrado, sem consultar a NG, e a regra dos dois grupos não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Irmao', cnpj: cnpjDeTeste() })
    const cnpjX = await cnpjIdDoGrupo(tx, x.grupoId)
    const irmao = await semearGrupo(tx, x.contaId, { prefixo: 'RFISC7', nome: 'IrmaoB', cnpj: cnpjDeTeste() })
    const cnpjIrmao = await cnpjIdDoGrupo(tx, irmao.grupoId)
    await gravarLinha(tx, x.grupoId, cnpjX, 'Venda de X')
    await gravarLinha(tx, irmao.grupoId, cnpjIrmao, 'Venda do irmao')
    await gravarCredencial(tx, irmao.grupoId, cnpjIrmao)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(admin, regraDe(x.grupoId, { cnpjGrupoId: cnpjIrmao, naturezaOperacao: 'Venda invasora' }), ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO })
    assert.deepEqual(ng.chamadas, [])
    assert.deepEqual(await linhaDaRegra(tx, x.grupoId), { cnpj_grupo_id: cnpjX, natureza_operacao: 'Venda de X' })
    assert.deepEqual(await linhaDaRegra(tx, irmao.grupoId), { cnpj_grupo_id: cnpjIrmao, natureza_operacao: 'Venda do irmao' })
  })
})

test('admin_socio de outra Conta: grupo alheio responde "Grupo não encontrado" e a regra não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Alheio', cnpj: cnpjDeTeste() })
    const cnpjX = await cnpjIdDoGrupo(tx, x.grupoId)
    const y = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'AlheioY', cnpj: cnpjDeTeste() })
    await gravarLinha(tx, x.grupoId, cnpjX, 'Venda de X')
    const socioDeY = { papel: 'admin_socio', lojaId: y.lojaId, contaId: y.contaId }
    await gravarCredencial(tx, x.grupoId, cnpjX)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(socioDeY, regraDe(x.grupoId, { naturezaOperacao: 'Venda invasora' }), ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: 'Grupo não encontrado' })
    assert.deepEqual(ng.chamadas, [])
    assert.deepEqual(await linhaDaRegra(tx, x.grupoId), { cnpj_grupo_id: cnpjX, natureza_operacao: 'Venda de X' })
  })
})

test('admin_socio com o próprio grupo e CNPJ de outra Conta: recusa com a frase de CNPJ não encontrado e não grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'CnpjAlheio', cnpj: cnpjDeTeste() })
    const cnpjX = await cnpjIdDoGrupo(tx, x.grupoId)
    const y = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'CnpjAlheioY', cnpj: cnpjDeTeste() })
    const cnpjY = await cnpjIdDoGrupo(tx, y.grupoId)
    await gravarLinha(tx, x.grupoId, cnpjX, 'Venda de X')
    await gravarLinha(tx, y.grupoId, cnpjY, 'Venda de Y')
    const socioDeY = { papel: 'admin_socio', lojaId: y.lojaId, contaId: y.contaId }
    await gravarCredencial(tx, x.grupoId, cnpjX)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(socioDeY, regraDe(y.grupoId, { cnpjGrupoId: cnpjX, naturezaOperacao: 'Venda invasora' }), ng.deps, tx)
    assert.deepEqual(r, { ok: false, erro: FRASE_CNPJ_NAO_ENCONTRADO })
    assert.deepEqual(ng.chamadas, [])
    assert.deepEqual(await linhaDaRegra(tx, x.grupoId), { cnpj_grupo_id: cnpjX, natureza_operacao: 'Venda de X' })
    assert.deepEqual(await linhaDaRegra(tx, y.grupoId), { cnpj_grupo_id: cnpjY, natureza_operacao: 'Venda de Y' })
  })
})

test('campos a mais no pedido não entram na regra gravada', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Extra', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    const outra = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'ExtraY', cnpj: cnpjDeTeste() })
    const pedidoComExtras = { ...regraDe(base.grupoId), contaId: outra.contaId, id: randomUUID(), nfAnoRevisao: true } as RegraPayload
    const r = await mod.salvarRegraFiscal(admin, pedidoComExtras, semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(await linhaDaRegra(tx, base.grupoId), { cnpj_grupo_id: cnpjA, natureza_operacao: 'Venda' })
    const colunas = (await tx.execute(sql`select nf_ano_revisao from regras_fiscais_saida where grupo_id = ${base.grupoId}`)) as unknown as {
      rows: { nf_ano_revisao: boolean }[]
    }
    assert.deepEqual(colunas.rows, [{ nf_ano_revisao: false }])
  })
})

test('pedido sem CFOP interno: devolve "Preencha" e não grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Preencha', cnpj: cnpjDeTeste() })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { cfopInterno: '' }), semNg, tx)
    assert.deepEqual(r, { ok: false, erro: 'Preencha: CFOP dentro da UF' })
    assert.equal(await contarRegras(tx, base.grupoId), 0)
  })
})

/** A classificação gravada na linha do grupo (uma só), como o banco a guarda. */
async function classificacaoGravada(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select class_trib_ibscbs from regras_fiscais_saida where grupo_id = ${grupoId}`)) as unknown as {
    rows: { class_trib_ibscbs: string | null }[]
  }
  return r.rows.map(l => l.class_trib_ibscbs)
}

test('regra sem a classificação do IBS/CBS: recusa nomeando o campo, e a regra que já existia não muda', async () => {
  await emTransacaoDesfeita(async tx => {
    const novo = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SemClassNova', cnpj: cnpjDeTeste() })
    for (const vazia of ['', '   ']) {
      const r = await mod.salvarRegraFiscal(admin, regraDe(novo.grupoId, { classTribIbsCbs: vazia }), semNg, tx)
      assert.deepEqual(r, { ok: false, erro: 'Preencha: Classificação tributária do IBS/CBS' }, `"${vazia}"`)
    }
    assert.equal(await contarRegras(tx, novo.grupoId), 0)

    const antiga = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SemClassAntiga', cnpj: cnpjDeTeste() })
    const cnpjAntiga = await cnpjIdDoGrupo(tx, antiga.grupoId)
    await gravarLinha(tx, antiga.grupoId, cnpjAntiga, 'Venda antiga')
    const r = await mod.salvarRegraFiscal(admin, regraDe(antiga.grupoId, { naturezaOperacao: 'Venda editada', classTribIbsCbs: '' }), semNg, tx)
    assert.deepEqual(r, { ok: false, erro: 'Preencha: Classificação tributária do IBS/CBS' })
    assert.deepEqual(await linhaDaRegra(tx, antiga.grupoId), { cnpj_grupo_id: cnpjAntiga, natureza_operacao: 'Venda antiga' })
  })
})

test('classificação do IBS/CBS vem por último na lista de campos que faltam', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SemVarios', cnpj: cnpjDeTeste() })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { cfopInterno: '', classTribIbsCbs: '' }), semNg, tx)
    assert.deepEqual(r, { ok: false, erro: 'Preencha: CFOP dentro da UF, Classificação tributária do IBS/CBS' })
  })
})

test('classificação do IBS/CBS com formato errado: recusa "use 6 números" e não grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'FormatoErrado', cnpj: cnpjDeTeste() })
    for (const errada of ['00001', '0000011', '00000A']) {
      const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { classTribIbsCbs: errada }), semNg, tx)
      assert.deepEqual(r, { ok: false, erro: 'Classificação tributária do IBS/CBS: use 6 números' }, errada)
    }
    assert.equal(await contarRegras(tx, base.grupoId), 0)
  })
})

test('classificação do IBS/CBS com 6 números e espaços nas pontas: grava só os 6 números', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SeisNumeros', cnpj: cnpjDeTeste() })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { classTribIbsCbs: ' 000001 ' }), semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(await classificacaoGravada(tx, base.grupoId), ['000001'])
  })
})

test('sem a classificação, a recusa de papel e a de grupo de outra Conta vêm antes, sem revelar nada do grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const x = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'OrdemX', cnpj: cnpjDeTeste() })
    const y = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'OrdemY', cnpj: cnpjDeTeste() })
    const auxDeX = { papel: 'aux_adm', lojaId: x.lojaId, contaId: x.contaId }
    const socioDeY = { papel: 'admin_socio', lojaId: y.lojaId, contaId: y.contaId }
    assert.deepEqual(await mod.salvarRegraFiscal(auxDeX, regraDe(x.grupoId, { classTribIbsCbs: '' }), semNg, tx), { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' })
    assert.deepEqual(await mod.salvarRegraFiscal(socioDeY, regraDe(x.grupoId, { classTribIbsCbs: '' }), semNg, tx), { ok: false, erro: 'Grupo não encontrado' })
    assert.equal(await contarRegras(tx, x.grupoId), 0)
  })
})

test('grupoId que não é uuid: responde "Grupo não encontrado", sem erro do banco', async () => {
  const r = await mod.salvarRegraFiscal(admin, regraDe('nao-e-uuid'), semNg, db)
  assert.deepEqual(r, { ok: false, erro: 'Grupo não encontrado' })
})

test('aux_adm: recusa com a frase de papel e não grava', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Papel', cnpj: cnpjDeTeste() })
    const auxAdm = { papel: 'aux_adm', lojaId: base.lojaId, contaId: base.contaId }
    const r = await mod.salvarRegraFiscal(auxAdm, regraDe(base.grupoId), semNg, tx)
    assert.deepEqual(r, { ok: false, erro: 'Acesso restrito a Admin Geral e Sócio' })
    assert.equal(await contarRegras(tx, base.grupoId), 0)
  })
})

test('regra com CST de 2 dígitos e a NG dizendo Simples Nacional: grava e devolve o aviso do regime', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Simples', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    await gravarCredencial(tx, base.grupoId, cnpjA)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId), ng.deps, tx)
    assert.deepEqual(r, { ok: true, aviso: FRASE_REGIME_SIMPLES })
  })
})

test('admin_socio do próprio grupo com regime divergente: grava e devolve o aviso do regime', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SocioAviso', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    await gravarCredencial(tx, base.grupoId, cnpjA)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: false } })
    const socio = { papel: 'admin_socio', lojaId: base.lojaId, contaId: base.contaId }
    const r = await mod.salvarRegraFiscal(socio, regraDe(base.grupoId, { cstIcmsInterno: '500', cstIcmsInterestadual: '500' }), ng.deps, tx)
    assert.deepEqual(r, { ok: true, aviso: FRASE_REGIME_NORMAL })
  })
})

test('regra com aviso de regime: a linha é gravada com os valores novos e a resposta traz o aviso', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Gravada', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    await gravarCredencial(tx, base.grupoId, cnpjA)
    await gravarLinha(tx, base.grupoId, cnpjA, 'Venda antiga')
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { naturezaOperacao: 'Venda nova' }), ng.deps, tx)
    assert.deepEqual(r, { ok: true, aviso: FRASE_REGIME_SIMPLES })
    assert.deepEqual(await linhaDaRegra(tx, base.grupoId), { cnpj_grupo_id: cnpjA, natureza_operacao: 'Venda nova' })
  })
})

test('NG fora do ar na hora de salvar a regra: a regra é gravada e a resposta não traz aviso', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'NgFora', cnpj: cnpjDeTeste() })
    const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
    await gravarCredencial(tx, base.grupoId, cnpjA)
    const ng = ngFalsa({}, { foraDoAr: true })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { naturezaOperacao: 'Venda fora' }), ng.deps, tx), { ok: true })
    assert.deepEqual(await linhaDaRegra(tx, base.grupoId), { cnpj_grupo_id: cnpjA, natureza_operacao: 'Venda fora' })
  })
})

test('token da NG ausente com credencial gravada: a regra é gravada e a resposta não traz aviso, sem consultar a NG', async () => {
  const antes = process.env.NOTAGATEWAY_TOKEN
  delete process.env.NOTAGATEWAY_TOKEN
  try {
    await emTransacaoDesfeita(async tx => {
      const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SemToken', cnpj: cnpjDeTeste() })
      const cnpjA = await cnpjIdDoGrupo(tx, base.grupoId)
      await gravarCredencial(tx, base.grupoId, cnpjA)
      const ng = ngFalsa({ [EMPRESA_NG]: '49366097000140' })
      assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { naturezaOperacao: 'Venda sem token' }), ng.deps, tx), { ok: true })
      assert.deepEqual(ng.chamadas, [])
      assert.deepEqual(await linhaDaRegra(tx, base.grupoId), { cnpj_grupo_id: cnpjA, natureza_operacao: 'Venda sem token' })
    })
  } finally {
    process.env.NOTAGATEWAY_TOKEN = antes
  }
})

test('grupo sem credencial no CNPJ: a regra é gravada sem nenhuma consulta à NG', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'SemCredencial', cnpj: cnpjDeTeste() })
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(base.grupoId), ng.deps, tx), { ok: true })
    assert.deepEqual(ng.chamadas, [])
  })
})

test('regra do 2º CNPJ com a credencial só dele: grava, e o aviso de regime vem da empresa do 2º CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await grupoDeDoisCnpjs(tx, 'AvisoDoB')
    await gravarLinha(tx, g.grupoId, g.cnpjA, 'Venda de A')
    await gravarCredencial(tx, g.grupoId, g.cnpjB)
    const ng = ngFalsa({ [EMPRESA_NG]: { cnpj: '49366097000140', optanteSimplesNacional: true } })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(g.grupoId, { cnpjGrupoId: g.cnpjB, naturezaOperacao: 'Venda de B' }), ng.deps, tx), { ok: true, aviso: FRASE_REGIME_SIMPLES })
    assert.deepEqual(ng.chamadas, [EMPRESA_NG])
    assert.deepEqual(await regrasDoGrupo(tx, g.grupoId), [
      { cnpj_grupo_id: g.cnpjA, natureza_operacao: 'Venda de A' },
      { cnpj_grupo_id: g.cnpjB, natureza_operacao: 'Venda de B' },
    ])
  })
})

async function crtDaRegra(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select crt from regras_fiscais_saida where grupo_id = ${grupoId}`)) as unknown as { rows: { crt: number }[] }
  return r.rows[0]?.crt
}

test('CRT opcional: salvar sem crt não muda o crt gravado, a regra nova nasce com o padrão e com crt grava o dele', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'CrtOpcional', cnpj: cnpjDeTeste() })
    const { crt: _fora, ...semCrt } = regraDe(base.grupoId, { naturezaOperacao: 'Venda sem crt' })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, semCrt, semNg, tx), { ok: true })
    assert.equal(await crtDaRegra(tx, base.grupoId), 3, 'regra nova sem crt fica com o padrão da coluna')
    await tx.execute(sql`update regras_fiscais_saida set crt = 1 where grupo_id = ${base.grupoId}`)
    assert.deepEqual(await mod.salvarRegraFiscal(admin, { ...semCrt, naturezaOperacao: 'Venda editada' }, semNg, tx), { ok: true })
    assert.deepEqual(await linhaDaRegra(tx, base.grupoId).then(l => l?.natureza_operacao), 'Venda editada')
    assert.equal(await crtDaRegra(tx, base.grupoId), 1, 'a edição sem crt deixa o crt que estava')
    assert.deepEqual(await mod.salvarRegraFiscal(admin, { ...semCrt, crt: 2 }, semNg, tx), { ok: true })
    assert.equal(await crtDaRegra(tx, base.grupoId), 2, 'com crt, grava o crt do pedido')
  })
})

async function numericosDaRegra(tx: Tx, grupoId: string) {
  const r = (await tx.execute(sql`select ibpt_federal, aliquota_pis from regras_fiscais_saida where grupo_id = ${grupoId}`)) as unknown as {
    rows: { ibpt_federal: string | null; aliquota_pis: string | null }[]
  }
  return r.rows[0] ?? null
}

test('vírgula decimal num campo numérico grava com ponto, na precisão da coluna', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Virgula939', cnpj: cnpjDeTeste() })
    const r = await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { ibptFederal: '5,93', aliquotaPis: '1,65' }), semNg, tx)
    assert.deepEqual(r, { ok: true })
    assert.deepEqual(await numericosDaRegra(tx, base.grupoId), { ibpt_federal: '5.93', aliquota_pis: '1.6500' })
  })
})

test('texto e número fora da precisão: devolve a frase com o nome do campo e não grava nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'RFISC7', nome: 'Recusa939', cnpj: cnpjDeTeste() })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { ibptFederal: '5,9,3' }), semNg, tx),
      { ok: false, erro: 'Tributos aprox. federal (%): use um número, ex.: 5,93' })
    assert.deepEqual(await mod.salvarRegraFiscal(admin, regraDe(base.grupoId, { aliquotaCofins: '100' }), semNg, tx),
      { ok: false, erro: 'Alíquota COFINS (%): use até 4 casas decimais e menos de 100, ex.: 3,00' })
    assert.equal(await contarRegras(tx, base.grupoId), 0)
  })
})
