// Teste de banco: a lista de CNPJs de Notas fiscais (#628, PR20). Postgres descartável, como grupo-emissor.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { randomInt } from 'node:crypto'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, idDoInsert, nomeDeTeste, semearContaVazia, semearGrupo, semearLoja, semearModelo, semearSegundoCnpj } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
type Usuario = Parameters<typeof import('@/lib/notagateway/notas-fiscais-tela').linhasPorCnpj>[0]
let db: Db['db']
let tela: typeof import('@/lib/notagateway/notas-fiscais-tela')
let emissor: typeof import('@/lib/notagateway/grupo-emissor')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  tela = await import('@/lib/notagateway/notas-fiscais-tela')
  emissor = await import('@/lib/notagateway/grupo-emissor')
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

const SEMENTE = { prefixo: 'LC628' }

/** Grupo com 1 CNPJ (o do cadastro) e a loja dele. */
async function grupoDeUmCnpj(tx: Tx, contaId: string, nome: string) {
  const g = await semearGrupo(tx, contaId, { ...SEMENTE, nome, cnpj: cnpjDeTeste() })
  return { ...g, cnpjId: await cnpjIdDoGrupo(tx, g.grupoId) }
}

/** Grupo com 2 CNPJs, cada um com a sua loja. O id do 1º sai antes de semear o 2º, e não há `update` em `grupos` depois. */
async function grupoComDoisCnpjs(tx: Tx, contaId: string, nome: string) {
  const g = await grupoDeUmCnpj(tx, contaId, nome)
  const cnpj2 = await semearSegundoCnpj(tx, g.grupoId)
  const loja2 = await semearLoja(tx, g.grupoId, nomeDeTeste(SEMENTE.prefixo, nome, 'Loja 2'), cnpj2)
  return { grupoId: g.grupoId, loja1: g.lojaId, loja2, cnpj1: g.cnpjId, cnpj2 }
}

async function a1(tx: Tx, grupoId: string, cnpjId: string, valido = true, titular = 'T', uf = 'MG', cnpj = '0') {
  await linhas(tx, sql`insert into certificados_digitais (grupo_id, cnpj_grupo_id, arquivo, senha, cnpj, titular, uf, valido_ate)
    values (${grupoId}, ${cnpjId}, 'x', 'x', ${cnpj}, ${titular}, ${uf}, ${valido ? sql`now() + interval '30 days'` : sql`now() - interval '1 day'`})`)
}

async function config(tx: Tx, grupoId: string, cnpjId: string, o: { ambiente?: string; logoEnviadaEm?: string | null; empresa?: string | null; token?: string; site?: string; logoEnviadaPor?: string } = {}) {
  await linhas(tx, sql`insert into notagateway_config (grupo_id, cnpj_grupo_id, token, empresa_id, ambiente, logo_enviada_em, site_danfe, logo_enviada_por)
    values (${grupoId}, ${cnpjId}, ${o.token ?? 'x'}, ${o.empresa === undefined ? 'e' : o.empresa}, ${o.ambiente ?? 'Homologacao'}, ${o.logoEnviadaEm ?? null}, ${o.site ?? null}, ${o.logoEnviadaPor ?? null})`)
}

async function regra(tx: Tx, grupoId: string, cnpjId: string) {
  await linhas(tx, sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno,
    cfop_interestadual, cst_icms_interestadual, cst_pis, cst_cofins, class_trib_ibscbs)
    values (${grupoId}, ${cnpjId}, 'Venda', '5102', '00', '6102', '00', '49', '49', '000001')`)
}

/** A1 válido, empresa na Nota Gateway e regra fiscal: o CNPJ fica pronto para emitir. */
async function deixarPronto(tx: Tx, grupoId: string, cnpjId: string, ambiente = 'Homologacao') {
  await a1(tx, grupoId, cnpjId)
  await config(tx, grupoId, cnpjId, { ambiente })
  await regra(tx, grupoId, cnpjId)
}

const socio = (contaId: string, lojaId: string | null, gruposAcesso: string[] = []): Usuario => ({ papel: 'admin_socio', lojaId, contaId, gruposAcesso })
const adminGeral: Usuario = { papel: 'admin_geral', lojaId: null, contaId: null, gruposAcesso: [] }

const TRES_FALTAS = () => [emissor.SEM_CERTIFICADO_A1, emissor.SEM_EMPRESA_NOTA_GATEWAY, emissor.SEM_REGRA_FISCAL]

test('grupo com 2 CNPJs: uma linha por CNPJ, em ordem de número, e o A pronto não torna o B pronto', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L1' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'L1')
    await deixarPronto(tx, g.grupoId, g.cnpj1)
    const res = await tela.linhasPorCnpj(socio(contaId, g.loja1), tx)
    assert.equal(res.length, 1)
    assert.equal(res[0].grupoId, g.grupoId)
    assert.equal(res[0].cnpjs.length, 2)
    const a = res[0].cnpjs.find(c => c.cnpjGrupoId === g.cnpj1)!
    const b = res[0].cnpjs.find(c => c.cnpjGrupoId === g.cnpj2)!
    assert.deepEqual(a.faltas, [])
    assert.deepEqual([a.a1?.valido, a.ng, a.regra], [true, { ambiente: 'Homologacao' }, true])
    assert.deepEqual(b.faltas, TRES_FALTAS())
    assert.deepEqual([b.a1, b.ng, b.regra, b.logoEnviadaEm], [null, null, false, null], 'o B não tem A1, empresa, regra nem logo')
    assert.deepEqual(res[0].cnpjs.map(c => c.cnpj), res[0].cnpjs.map(c => c.cnpj).sort())
  })
})

test('cada CNPJ mostra o ambiente e a data da logo do seu próprio cadastro na Nota Gateway', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L2' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'L2')
    await config(tx, g.grupoId, g.cnpj1, { ambiente: 'Producao', logoEnviadaEm: '2026-12-02T15:00:00Z' })
    await config(tx, g.grupoId, g.cnpj2, { ambiente: 'Homologacao', logoEnviadaEm: '2026-12-04T15:00:00Z' })
    const [grupo] = await tela.linhasPorCnpj(socio(contaId, g.loja1), tx)
    assert.equal(grupo.cnpjs.length, 2)
    const a = grupo.cnpjs.find(c => c.cnpjGrupoId === g.cnpj1)!
    const b = grupo.cnpjs.find(c => c.cnpjGrupoId === g.cnpj2)!
    assert.deepEqual([a.ng, b.ng], [{ ambiente: 'Producao' }, { ambiente: 'Homologacao' }])
    assert.deepEqual([a.logoEnviadaEm, b.logoEnviadaEm], ['2026-12-02T15:00:00.000Z', '2026-12-04T15:00:00.000Z'])
  })
})

test('grupo com 1 CNPJ: uma linha com o cadastro, as lojas e o estado do único CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L3' })
    const g = await grupoDeUmCnpj(tx, contaId, 'L3')
    await linhas(tx, sql`update cnpjs_grupo set razao_social = 'Razão L3' where id = ${g.cnpjId}`)
    await deixarPronto(tx, g.grupoId, g.cnpjId, 'Producao')
    const res = await tela.linhasPorCnpj(socio(contaId, g.lojaId), tx)
    assert.equal(res.length, 1)
    assert.equal(res[0].grupoNome, nomeDeTeste(SEMENTE.prefixo, 'L3'))
    assert.equal(res[0].contaNome, nomeDeTeste(SEMENTE.prefixo, 'L3'))
    assert.equal(res[0].cnpjs.length, 1)
    const [c] = res[0].cnpjs
    assert.equal(c.cnpjGrupoId, g.cnpjId)
    assert.equal(c.cnpj, await cnpjDoId(tx, g.cnpjId))
    assert.equal(c.razaoSocial, 'Razão L3')
    assert.deepEqual(c.lojas, [nomeDeTeste(SEMENTE.prefixo, 'L3', 'Loja')])
    assert.equal(c.a1?.valido, true)
    assert.match(c.a1!.validoAte, /^\d{4}-\d{2}-\d{2}$/)
    assert.deepEqual(c.ng, { ambiente: 'Producao' })
    assert.equal(c.regra, true)
    assert.equal(c.logoEnviadaEm, null)
    assert.deepEqual(c.faltas, [])
  })
})

test('o A1 do grupo é do CNPJ A: a linha do B não mostra A1 nenhum e acusa a falta, mesmo com config e regra do B', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L4' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'L4')
    await a1(tx, g.grupoId, g.cnpj1)
    await config(tx, g.grupoId, g.cnpj2)
    await regra(tx, g.grupoId, g.cnpj2)
    const [grupo] = await tela.linhasPorCnpj(socio(contaId, g.loja1), tx)
    assert.equal(grupo.cnpjs.length, 2)
    const a = grupo.cnpjs.find(c => c.cnpjGrupoId === g.cnpj1)!
    const b = grupo.cnpjs.find(c => c.cnpjGrupoId === g.cnpj2)!
    assert.equal(a.a1?.valido, true)
    assert.equal(b.a1, null)
    assert.deepEqual(b.faltas, [emissor.SEM_CERTIFICADO_A1])
    assert.deepEqual(a.faltas, [emissor.SEM_EMPRESA_NOTA_GATEWAY, emissor.SEM_REGRA_FISCAL])
  })
})

test('isolamento: o sócio da Conta A não vê grupo, CNPJ nem Rede da Conta B, nem com o grupo de B no grupos_acesso; o admin_geral vê as duas', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaVazia(tx, { ...SEMENTE, nome: 'L5A' })
    const b = await semearContaVazia(tx, { ...SEMENTE, nome: 'L5B' })
    const a1g = await grupoDeUmCnpj(tx, a, 'L5A1')
    const a2g = await grupoDeUmCnpj(tx, a, 'L5A2')
    const b1g = await grupoDeUmCnpj(tx, b, 'L5B1')
    await deixarPronto(tx, b1g.grupoId, b1g.cnpjId)
    const doSocio = await tela.linhasPorCnpj(socio(a, a1g.lojaId, [a2g.grupoId, b1g.grupoId]), tx)
    assert.deepEqual(doSocio.map(g => g.grupoId).sort(), [a1g.grupoId, a2g.grupoId].sort())
    assert.ok(!JSON.stringify(doSocio).includes('L5B'), 'nada de B (nome da Rede ou do grupo) na lista de A')
    const nossos = [a1g.grupoId, a2g.grupoId, b1g.grupoId]
    const doAdmin = (await tela.linhasPorCnpj(adminGeral, tx)).filter(g => nossos.includes(g.grupoId))
    assert.deepEqual(doAdmin.map(g => g.grupoId).sort(), [...nossos].sort())
    assert.equal(doAdmin.find(g => g.grupoId === b1g.grupoId)!.cnpjs[0].cnpjGrupoId, b1g.cnpjId)
  })
})

test('isolamento na consulta: grupo de outra Conta no pedido não volta; sem Conta no escopo (admin_geral) volta', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearContaVazia(tx, { ...SEMENTE, nome: 'L5CA' })
    const b = await semearContaVazia(tx, { ...SEMENTE, nome: 'L5CB' })
    const ga = await grupoDeUmCnpj(tx, a, 'L5CA1')
    const gb = await grupoDeUmCnpj(tx, b, 'L5CB1')
    await deixarPronto(tx, gb.grupoId, gb.cnpjId)
    const daContaA = await tela.linhasDosGrupos([ga.grupoId, gb.grupoId], a, tx)
    assert.deepEqual(daContaA.map(g => g.grupoId), [ga.grupoId])
    assert.ok(!JSON.stringify(daContaA).includes('L5CB'), 'nem o nome do grupo nem o da Rede de B no que voltou para a Conta A')
    const semConta = await tela.linhasDosGrupos([ga.grupoId, gb.grupoId], null, tx)
    assert.deepEqual(semConta.map(g => g.grupoId).sort(), [ga.grupoId, gb.grupoId].sort())
  })
})

test('quem não é admin_geral nem sócio recebe lista vazia, mesmo com grupo na loja e no grupos_acesso; sócio sem Conta também', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L6' })
    const g = await grupoDeUmCnpj(tx, contaId, 'L6')
    await deixarPronto(tx, g.grupoId, g.cnpjId)
    for (const papel of ['aux_adm', 'vendedor', 'mecanico', 'motorista']) {
      assert.deepEqual(await tela.linhasPorCnpj({ papel, lojaId: g.lojaId, contaId, gruposAcesso: [g.grupoId] }, tx), [], papel)
    }
    assert.deepEqual(await tela.linhasPorCnpj({ papel: 'admin_socio', lojaId: g.lojaId, contaId: null, gruposAcesso: [g.grupoId] }, tx), [])
    assert.equal((await tela.linhasPorCnpj(socio(contaId, g.lojaId), tx)).length, 1, 'o sócio da mesma Conta vê')
  })
})

test('as faltas de cada linha são as da emissão (faltasParaEmitir), CNPJ a CNPJ', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L7' })
    const dois = await grupoComDoisCnpjs(tx, contaId, 'L7a')
    await deixarPronto(tx, dois.grupoId, dois.cnpj1)
    const um = await grupoDeUmCnpj(tx, contaId, 'L7b')
    await a1(tx, um.grupoId, um.cnpjId, false)
    await config(tx, um.grupoId, um.cnpjId)
    const res = await tela.linhasPorCnpj(socio(contaId, dois.loja1, [um.grupoId]), tx)
    const todas = res.flatMap(g => g.cnpjs.map(c => ({ grupoId: g.grupoId, c })))
    assert.deepEqual(todas.map(x => x.c.faltas.length).sort(), [0, 2, 3], 'pronto, A1 vencido e sem regra, e sem nada')
    for (const { grupoId, c } of todas) {
      assert.deepEqual(c.faltas, await emissor.faltasParaEmitir(grupoId, c.cnpjGrupoId, tx), c.cnpjGrupoId)
    }
  })
})

test('regra gravada sem a classificação do IBS/CBS: a linha mostra a regra como incompleta e o CNPJ falta só a classificação', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L9x' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'L9x')
    await deixarPronto(tx, g.grupoId, g.cnpj1)
    await deixarPronto(tx, g.grupoId, g.cnpj2)
    await linhas(tx, sql`update regras_fiscais_saida set class_trib_ibscbs = null where cnpj_grupo_id = ${g.cnpj2}`)
    const res = await tela.linhasPorCnpj(socio(contaId, g.loja1), tx)
    const completo = uma(res, g.cnpj1)
    const incompleto = uma(res, g.cnpj2)
    assert.deepEqual([completo.regra, completo.classificacaoIbsCbs, completo.faltas], [true, true, []])
    assert.deepEqual([incompleto.regra, incompleto.classificacaoIbsCbs, incompleto.faltas], [true, false, ['sem classificação tributária do IBS/CBS na regra fiscal']])
    assert.equal(incompleto.valoresDaRegra?.classTribIbsCbs, '', 'o formulário abre com o campo vazio, para o contador preencher')
  })
})

test('grupo sem CNPJ ativo aparece sem linhas; o CNPJ inativo de um grupo com 2 não aparece', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L8' })
    const semAtivo = await grupoDeUmCnpj(tx, contaId, 'L8a')
    await linhas(tx, sql`update cnpjs_grupo set ativo = false where id = ${semAtivo.cnpjId}`)
    const dois = await grupoComDoisCnpjs(tx, contaId, 'L8b')
    await linhas(tx, sql`update cnpjs_grupo set ativo = false where id = ${dois.cnpj2}`)
    const res = await tela.linhasPorCnpj(socio(contaId, semAtivo.lojaId, [dois.grupoId]), tx)
    assert.equal(res.length, 2)
    assert.deepEqual(res.find(g => g.grupoId === semAtivo.grupoId)!.cnpjs, [])
    assert.deepEqual(res.find(g => g.grupoId === dois.grupoId)!.cnpjs.map(c => c.cnpjGrupoId), [dois.cnpj1])
  })
})

test('lojas do CNPJ: só as ativas, por nome; CNPJ sem loja volta com lista vazia', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L9' })
    const g = await grupoDeUmCnpj(tx, contaId, 'L9')
    const cnpjSemLoja = await semearSegundoCnpj(tx, g.grupoId)
    await semearLoja(tx, g.grupoId, nomeDeTeste(SEMENTE.prefixo, 'L9', 'Loja Z'), g.cnpjId)
    const inativa = await semearLoja(tx, g.grupoId, nomeDeTeste(SEMENTE.prefixo, 'L9', 'Loja Inativa'), g.cnpjId)
    await linhas(tx, sql`update lojas set ativa = false where id = ${inativa}`)
    const [grupo] = await tela.linhasPorCnpj(socio(contaId, g.lojaId), tx)
    assert.equal(grupo.cnpjs.length, 2)
    assert.deepEqual(grupo.cnpjs.find(c => c.cnpjGrupoId === g.cnpjId)!.lojas, [nomeDeTeste(SEMENTE.prefixo, 'L9', 'Loja'), nomeDeTeste(SEMENTE.prefixo, 'L9', 'Loja Z')])
    assert.deepEqual(grupo.cnpjs.find(c => c.cnpjGrupoId === cnpjSemLoja)!.lojas, [])
  })
})

test('o número de consultas não cresce com os grupos e os CNPJs (sem N+1)', async () => {
  await emTransacaoDesfeita(async tx => {
    let consultas = 0
    const contada = new Proxy(tx, {
      get(alvo, nome, receptor) {
        const valor = Reflect.get(alvo, nome, receptor)
        if (nome !== 'select' && nome !== 'execute') return valor
        consultas++
        return (valor as (...a: unknown[]) => unknown).bind(alvo)
      },
    })
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L10' })
    const pequeno = await grupoDeUmCnpj(tx, contaId, 'L10a')
    await tela.linhasPorCnpj(socio(contaId, pequeno.lojaId), contada)
    const dasConsultasDeUm = consultas
    const outros = [await grupoComDoisCnpjs(tx, contaId, 'L10b'), await grupoComDoisCnpjs(tx, contaId, 'L10c'), await grupoComDoisCnpjs(tx, contaId, 'L10d')]
    consultas = 0
    const res = await tela.linhasPorCnpj(socio(contaId, pequeno.lojaId, outros.map(o => o.grupoId)), contada)
    assert.equal(res.flatMap(g => g.cnpjs).length, 7, '1 CNPJ do primeiro grupo e 2 de cada um dos outros 3')
    assert.equal(consultas, dasConsultasDeUm)
  })
})

/**
 * Moto da loja com o CNPJ de entrada dado. O grupo de entrada é o do CNPJ (a FK do banco exige o par), e por isso dá para
 * montar a moto de uma Conta com o CNPJ de outra, que o banco não proíbe e a tela nunca deve contar.
 */
async function motoNaLoja(tx: Tx, lojaId: string, cnpjEntradaId: string, o: { disponibilidade?: string | null; arquivada?: boolean; comFicha?: boolean } = {}) {
  const chassi = `FIC${randomInt(10 ** 9)}`
  const modeloId = await semearModelo(tx, `FIC ${chassi}`)
  const disponibilidade = o.disponibilidade === undefined ? 'disponivel' : o.disponibilidade
  // O banco só aceita moto arquivada com quem arquivou e o motivo (motos_arquivo_completo).
  const arquivadaPor = o.arquivada
    ? await idDoInsert(tx, sql`insert into usuarios (id, nome, email, papel) values (gen_random_uuid(), 'Arquivou', ${`fic-${chassi}@teste.invalid`.toLowerCase()}, 'admin_geral') returning id`)
    : null
  const motoId = await idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, disponibilidade, cnpj_entrada_id, grupo_entrada_id, arquivada_em, arquivada_por, motivo_arquivo)
    values (${chassi}, ${modeloId}, ${lojaId}, 'AZUL', '1', ${disponibilidade}, ${cnpjEntradaId}, (select grupo_id from cnpjs_grupo where id = ${cnpjEntradaId}),
      ${o.arquivada ? sql`now()` : null}, ${arquivadaPor}, ${o.arquivada ? 'teste' : null})
    returning id`)
  if (o.comFicha) await linhas(tx, sql`insert into motos_fiscal (moto_id, emitente_cnpj, ncm) values (${motoId}, '1', '87116000')`)
  return motoId
}

const fichasDe = (grupos: Awaited<ReturnType<typeof tela.linhasPorCnpj>>, cnpjGrupoId: string) =>
  grupos.flatMap(g => g.cnpjs).find(c => c.cnpjGrupoId === cnpjGrupoId)!.fichas

test('TE1: as fichas de cada CNPJ são as das motos que ele emite (o CNPJ de entrada), onde quer que a moto esteja', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'TE1' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'TE1')
    const cd = await idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo) values (${nomeDeTeste(SEMENTE.prefixo, 'TE1', 'CD')}, 'C', 'R', ${g.grupoId}, 'cd') returning id`)
    await motoNaLoja(tx, g.loja1, g.cnpj1, { comFicha: true })
    await motoNaLoja(tx, g.loja1, g.cnpj1)
    await motoNaLoja(tx, g.loja2, g.cnpj1, { comFicha: true }) // comprada pelo CNPJ 1 e parada na loja do CNPJ 2: emite o CNPJ 1
    await motoNaLoja(tx, g.loja2, g.cnpj2)
    await motoNaLoja(tx, cd, g.cnpj2, { comFicha: true }) // no CD (sem CNPJ): quem emite é o de entrada
    const res = await tela.linhasPorCnpj(socio(contaId, g.loja1), tx)
    assert.deepEqual(fichasDe(res, g.cnpj1), { total: 3, comFicha: 2 })
    assert.deepEqual(fichasDe(res, g.cnpj2), { total: 2, comFicha: 1 })
  })
})

test('TE2: moto arquivada ou fora de "disponível" não conta; moto com o CNPJ de entrada de outra Conta conta no CNPJ da loja, como a emissão, e nunca no da outra Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaA = await semearContaVazia(tx, { ...SEMENTE, nome: 'TE2A' })
    const contaB = await semearContaVazia(tx, { ...SEMENTE, nome: 'TE2B' })
    // Chave ligada nas duas: o que barra o CNPJ de entrada de outra Conta é a Conta do grupo de entrada, não a chave desligada.
    await linhas(tx, sql`update contas set transferencia_entre_grupos = true where id in (${contaA}, ${contaB})`)
    const a = await grupoDeUmCnpj(tx, contaA, 'TE2A')
    const b = await grupoDeUmCnpj(tx, contaB, 'TE2B')
    await motoNaLoja(tx, a.lojaId, a.cnpjId, { comFicha: true })
    await motoNaLoja(tx, b.lojaId, b.cnpjId)
    // Dado forjado: o banco só exige que o CNPJ de entrada seja do grupo de entrada, não que seja da Conta da loja.
    const naLojaDeB = await motoNaLoja(tx, b.lojaId, a.cnpjId)
    const naLojaDeA = await motoNaLoja(tx, a.lojaId, b.cnpjId)
    await motoNaLoja(tx, a.lojaId, a.cnpjId, { arquivada: true })
    await motoNaLoja(tx, a.lojaId, a.cnpjId, { disponibilidade: 'reservada' })
    await motoNaLoja(tx, a.lojaId, a.cnpjId, { disponibilidade: null })
    assert.equal((await emissor.grupoEmissorDaVenda(naLojaDeB, b.lojaId, tx))?.cnpjGrupoId, b.cnpjId, 'a emissão cai no CNPJ da loja')
    assert.equal((await emissor.grupoEmissorDaVenda(naLojaDeA, a.lojaId, tx))?.cnpjGrupoId, a.cnpjId, 'a emissão cai no CNPJ da loja')
    const doSocioDeA = await tela.linhasPorCnpj(socio(contaA, a.lojaId), tx)
    assert.deepEqual(fichasDe(doSocioDeA, a.cnpjId), { total: 2, comFicha: 1 })
    const doAdmin = await tela.linhasPorCnpj(adminGeral, tx)
    assert.deepEqual(fichasDe(doAdmin, a.cnpjId), { total: 2, comFicha: 1 })
    assert.deepEqual(fichasDe(doAdmin, b.cnpjId), { total: 2, comFicha: 0 })
  })
})

// A moto comprada pelo grupo 1 e parada na loja do grupo 2 da mesma Conta: a NF sai pelo CNPJ que a comprou só com a chave de transferência da
// Conta ligada; desligada, sai pelo da loja onde ela está (`grupoEmissorDasMotos`). A contagem das fichas tem de pôr a moto no mesmo CNPJ.
for (const ligada of [true, false]) {
  test(`TE3: moto comprada por outro grupo da Conta, com a chave de transferência ${ligada ? 'ligada' : 'desligada'}, conta no CNPJ ${ligada ? 'que a comprou' : 'da loja onde está'}, o mesmo por onde a emissão a emite`, async () => {
    await emTransacaoDesfeita(async tx => {
      const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: `TE3 ${ligada}` })
      await linhas(tx, sql`update contas set transferencia_entre_grupos = ${ligada} where id = ${contaId}`)
      const comprou = await grupoDeUmCnpj(tx, contaId, `TE3 ${ligada} comprou`)
      const loja = await grupoDeUmCnpj(tx, contaId, `TE3 ${ligada} loja`)
      const motoId = await motoNaLoja(tx, loja.lojaId, comprou.cnpjId, { comFicha: true })
      const res = await tela.linhasPorCnpj(socio(contaId, comprou.lojaId, [loja.grupoId]), tx)
      const contou = { total: 1, comFicha: 1 }
      const naoContou = { total: 0, comFicha: 0 }
      assert.deepEqual([fichasDe(res, comprou.cnpjId), fichasDe(res, loja.cnpjId)], ligada ? [contou, naoContou] : [naoContou, contou])
      const ondeContou = [comprou, loja].find(g => fichasDe(res, g.cnpjId).total === 1)
      assert.equal((await emissor.grupoEmissorDaVenda(motoId, loja.lojaId, tx))?.cnpjGrupoId, ondeContou?.cnpjId, 'a emissão sai pelo CNPJ em que a contagem pôs a moto')
    })
  })
}

const uma = (res: Awaited<ReturnType<typeof tela.linhasPorCnpj>>, cnpjGrupoId: string) => res.flatMap(g => g.cnpjs).find(c => c.cnpjGrupoId === cnpjGrupoId)!

test('L1C: grupo com 1 CNPJ: a linha traz o titular e a UF do A1, os valores da regra, o site, quem enviou a logo e o ambiente, sem o id da empresa na NG nem o token', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'L1C' })
    const g = await grupoDeUmCnpj(tx, contaId, 'L1C')
    const quem = await idDoInsert(tx, sql`insert into usuarios (id, nome, email, papel) values (gen_random_uuid(), 'Quem Enviou', ${`l1c-${randomInt(10 ** 9)}@teste.invalid`}, 'admin_geral') returning id`)
    await a1(tx, g.grupoId, g.cnpjId, true, 'EMPRESA L1C LTDA', 'MG')
    await config(tx, g.grupoId, g.cnpjId, { ambiente: 'Producao', empresa: 'empresa-secreta-l1c', token: 'token-secreto-l1c', logoEnviadaEm: '2026-12-02T15:00:00Z', site: 'www.l1c.com.br', logoEnviadaPor: quem })
    await linhas(tx, sql`insert into regras_fiscais_saida (grupo_id, cnpj_grupo_id, natureza_operacao, cfop_interno, cst_icms_interno, cfop_interestadual, cst_icms_interestadual,
      aliquota_icms_interestadual, cst_pis, aliquota_pis, cst_cofins, origem_fixa, ibpt_federal, crt)
      values (${g.grupoId}, ${g.cnpjId}, 'Venda L1C', '5405', '60', '6404', '00', 12, '01', 0.65, '01', '0', 31.6, 1)`)
    const res = await tela.linhasPorCnpj(socio(contaId, g.lojaId), tx)
    const c = uma(res, g.cnpjId)
    assert.deepEqual([c.a1?.titular, c.a1?.uf, c.a1?.valido], ['EMPRESA L1C LTDA', 'MG', true])
    assert.deepEqual(c.ng, { ambiente: 'Producao' })
    assert.equal(c.regra, true)
    assert.deepEqual(c.valoresDaRegra, {
      naturezaOperacao: 'Venda L1C', cfopInterno: '5405', cstIcmsInterno: '60', cfopInterestadual: '6404', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12.00',
      cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '', cstIpi: '', cstIbsCbs: '', classTribIbsCbs: '', origemFixa: '0', ibptFederal: '31.60', ibptEstadual: '',
    })
    assert.deepEqual([c.siteDanfe, c.logoEnviadaPor, c.logoEnviadaEm], ['www.l1c.com.br', 'Quem Enviou', '2026-12-02T15:00:00.000Z'])
    assert.ok(!JSON.stringify(res).includes('empresa-secreta-l1c'), 'a lista vai para a tela: sem o id da empresa na NG')
    assert.ok(!JSON.stringify(res).includes('token-secreto-l1c'), 'nem o token')
    assert.ok(!('crt' in c.valoresDaRegra!), 'o regime vem da NG (Q6a): o CRT não vai para o painel')
  })
})

test('regra e A1 são de cada CNPJ: o CNPJ sem regra e sem A1 volta com valores nulos, mesmo no grupo cujo outro CNPJ tem os dois', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'RA1' })
    const g = await grupoComDoisCnpjs(tx, contaId, 'RA1')
    await deixarPronto(tx, g.grupoId, g.cnpj1)
    const res = await tela.linhasPorCnpj(socio(contaId, g.loja1), tx)
    assert.equal(uma(res, g.cnpj1).valoresDaRegra?.naturezaOperacao, 'Venda')
    const b = uma(res, g.cnpj2)
    assert.deepEqual([b.valoresDaRegra, b.a1, b.regra, b.siteDanfe, b.logoEnviadaPor], [null, null, false, null, null])
  })
})

test('o A1 traz o CNPJ do certificado, que pode ser outro da mesma raiz, e não o da linha', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'A1CNPJ' })
    const g = await grupoDeUmCnpj(tx, contaId, 'A1CNPJ')
    const daLinha = await cnpjDoId(tx, g.cnpjId)
    const doCertificado = `${daLinha.slice(0, 8)}${daLinha.slice(8, 12) === '0001' ? '0002' : '0001'}00`
    await a1(tx, g.grupoId, g.cnpjId, true, 'MATRIZ A1CNPJ LTDA', 'MG', doCertificado)
    const c = uma(await tela.linhasPorCnpj(socio(contaId, g.lojaId), tx), g.cnpjId)
    assert.deepEqual([c.cnpj, c.a1?.cnpj], [daLinha, doCertificado])
  })
})

test('P2/P3: a cópia por grupo de antes do #628 só vale para o CNPJ do grupo de 1 CNPJ; com 2 CNPJs (ativos ou não) nenhum a herda', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'P23' })
    const um = await grupoDeUmCnpj(tx, contaId, 'P23a')
    await config(tx, um.grupoId, um.cnpjId, { logoEnviadaEm: '2026-12-02T15:00:00Z' })
    const semLogo = await grupoDeUmCnpj(tx, contaId, 'P23b')
    await config(tx, semLogo.grupoId, semLogo.cnpjId)
    const dois = await grupoComDoisCnpjs(tx, contaId, 'P23c')
    await config(tx, dois.grupoId, dois.cnpj1, { logoEnviadaEm: '2026-12-02T15:00:00Z' })
    await config(tx, dois.grupoId, dois.cnpj2, { logoEnviadaEm: '2026-12-03T15:00:00Z', empresa: 'e2' })
    const desativado = await grupoDeUmCnpj(tx, contaId, 'P23d')
    await config(tx, desativado.grupoId, desativado.cnpjId, { logoEnviadaEm: '2026-12-02T15:00:00Z' })
    const outro = await semearSegundoCnpj(tx, desativado.grupoId)
    await linhas(tx, sql`update cnpjs_grupo set ativo = false where id = ${outro}`)
    const res = await tela.linhasPorCnpj(socio(contaId, um.lojaId, [semLogo.grupoId, dois.grupoId, desativado.grupoId]), tx)
    assert.deepEqual(uma(res, um.cnpjId).caminhosDaLogo, [`${um.cnpjId}/logo.png`, `${um.grupoId}/logo.png`], 'grupo de 1 CNPJ: o dele e o do grupo')
    assert.deepEqual(uma(res, semLogo.cnpjId).caminhosDaLogo, [], 'sem logo enviada, nada a procurar')
    assert.deepEqual(uma(res, dois.cnpj1).caminhosDaLogo, [`${dois.cnpj1}/logo.png`], 'com 2 CNPJs o legado não é de nenhum')
    assert.deepEqual(uma(res, dois.cnpj2).caminhosDaLogo, [`${dois.cnpj2}/logo.png`])
    assert.deepEqual(uma(res, desativado.cnpjId).caminhosDaLogo, [`${desativado.cnpjId}/logo.png`], 'o CNPJ desativado também conta como CNPJ do grupo')
  })
})

test('credencial gravada sem o id da empresa na NG: o CNPJ fica sem empresa na linha, com o ambiente gravado, e a falta aparece; o token gravado não vai para a tela', async () => {
  await emTransacaoDesfeita(async tx => {
    const contaId = await semearContaVazia(tx, { ...SEMENTE, nome: 'SEMEMP' })
    const g = await grupoDeUmCnpj(tx, contaId, 'SEMEMP')
    await config(tx, g.grupoId, g.cnpjId, { empresa: null, token: 'token-legado-sememp', ambiente: 'Producao' })
    const res = await tela.linhasPorCnpj(socio(contaId, g.lojaId), tx)
    const c = uma(res, g.cnpjId)
    assert.equal(c.ng, null)
    assert.equal(c.ambienteGravado, 'Producao')
    assert.ok(c.faltas.includes(emissor.SEM_EMPRESA_NOTA_GATEWAY))
    assert.ok(!JSON.stringify(res).includes('token-legado-sememp'))
  })
})
