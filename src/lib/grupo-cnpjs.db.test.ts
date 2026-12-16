// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local -- --manter`, depois `DATABASE_URL=<url> TEST_DATABASE_URL=<url> npm run test:db`.
// CNPJs do grupo (#626, ADR-0026): triggers de preenchimento e travas do banco. As leituras por Conta
// ficam em grupo-cnpjs-leitura.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { formatarCpfCnpj } from '@/lib/documento'
import { cnpjDeTeste, cnpjIdDoGrupo, idDoInsert, recusado, semearContaBase, semearContaVazia, semearGrupo, semearLoja, semearModelo, semearSegundoCnpj } from '@/test/semear-conta'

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

const PREFIXO = 'GC626'
// Sorteados uma vez por arquivo: o índice único de cnpjs_grupo vale entre os arquivos do test:db, que rodam em paralelo.
const DIGITOS_A = cnpjDeTeste()
const DIGITOS_B = cnpjDeTeste()
const DIGITOS_C = cnpjDeTeste()

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

async function semearMoto(tx: Tx, lojaId: string, modeloId: string, grupoEntradaId: string | null, sufixo: string) {
  return idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, grupo_entrada_id)
    values (${`${PREFIXO}-${sufixo}-${randomUUID()}`}, ${modeloId}, ${lojaId}, 'CINZA', 'NF626', ${grupoEntradaId}) returning id`)
}

test('grupo novo nasce com 1 CNPJ do grupo: só dígitos e os dados do cadastro', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'Cadastro' })
  const grupoId = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador)
    values ('G', ${formatarCpfCnpj(DIGITOS_A)}, ${contaId}, 'Razão', 'Rua 1', 'Cidade', 'Comarca', 'contador@teste.invalid') returning id`)
  const [linha] = await linhas(tx, sql`select cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo
    from cnpjs_grupo where grupo_id = ${grupoId}`)
  assert.deepEqual(linha, {
    cnpj: DIGITOS_A, razao_social: 'Razão', endereco_sede: 'Rua 1', cidade_sede: 'Cidade',
    comarca_foro: 'Comarca', email_contador: 'contador@teste.invalid', ativo: true,
  })
}))

test('editar CNPJ, razão, sede, comarca, e-mail e situação do grupo, num UPDATE, acompanha a linha do CNPJ do grupo', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Edita', cnpj: DIGITOS_A })
  await tx.execute(sql`update grupos set cnpj = ${formatarCpfCnpj(DIGITOS_B)}, razao_social = 'Nova', endereco_sede = 'Rua 2',
    cidade_sede = 'Nova Cidade', comarca_foro = 'Nova Comarca', email_contador = 'novo@teste.invalid', ativo = false
    where id = ${base.grupoId}`)
  const [linha] = await linhas(tx, sql`select cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo
    from cnpjs_grupo where grupo_id = ${base.grupoId}`)
  assert.deepEqual(linha, {
    cnpj: DIGITOS_B, razao_social: 'Nova', endereco_sede: 'Rua 2', cidade_sede: 'Nova Cidade',
    comarca_foro: 'Nova Comarca', email_contador: 'novo@teste.invalid', ativo: false,
  })
}))

// #632, etapa A (0253): grupo sem CNPJ e grupo com 2 CNPJs.
test('grupo sem CNPJ é gravado e não ganha linha em cnpjs_grupo', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'SemCnpj' })
  const grupoId = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${`${PREFIXO} Sem CNPJ`}, null, ${contaId}) returning id`)
  assert.deepEqual(await linhas(tx, sql`select cnpj from grupos where id = ${grupoId}`), [{ cnpj: null }])
  assert.deepEqual(await linhas(tx, sql`select id from cnpjs_grupo where grupo_id = ${grupoId}`), [])
}))

test('grupo sem CNPJ: loja nova sem CNPJ escolhido é recusada (o banco não chuta)', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'SemCnpjLoja' })
  const grupoId = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${`${PREFIXO} Sem CNPJ loja`}, null, ${contaId}) returning id`)
  await recusado(tx, sp => semearLoja(sp, grupoId, 'Sem CNPJ'), { codigo: '23514', constraint: 'lojas_cnpj_por_tipo_check' })
}))

test('grupo com 2 CNPJs: editar o cadastro do grupo não altera nenhuma das 2 linhas de cnpjs_grupo', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'EspelhoDois', cnpj: DIGITOS_A })
  await semearSegundoCnpj(tx, base.grupoId)
  const dadosDasLinhas = sql`select cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo
    from cnpjs_grupo where grupo_id = ${base.grupoId} order by cnpj`
  const antes = await linhas(tx, dadosDasLinhas)
  assert.equal(antes.length, 2)
  await tx.execute(sql`update grupos set cnpj = ${formatarCpfCnpj(DIGITOS_B)}, razao_social = 'Nova', endereco_sede = 'Rua 2',
    cidade_sede = 'Nova Cidade', comarca_foro = 'Nova Comarca', email_contador = 'novo@teste.invalid', ativo = false
    where id = ${base.grupoId}`)
  assert.deepEqual(await linhas(tx, dadosDasLinhas), antes)
  assert.deepEqual(await linhas(tx, sql`select razao_social, ativo from grupos where id = ${base.grupoId}`), [{ razao_social: 'Nova', ativo: false }])
}))

test('mesmo CNPJ duas vezes no mesmo grupo é recusado pelo banco', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Repete', cnpj: DIGITOS_A })
  await recusado(tx, sp => sp.execute(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${DIGITOS_A})`),
    { codigo: '23505', constraint: 'cnpjs_grupo_grupo_cnpj_key' })
}))

test('CNPJ com 13 números não entra no grupo, nem no cadastro nem na edição', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'Treze' })
  await recusado(tx, sp => sp.execute(sql`insert into grupos (nome, cnpj, conta_id) values ('X', '1111111100011', ${contaId})`),
    { codigo: '23514', constraint: 'cnpjs_grupo_cnpj_14_digitos' })
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Treze2', cnpj: DIGITOS_A })
  await recusado(tx, sp => sp.execute(sql`update grupos set cnpj = '1111111100011' where id = ${base.grupoId}`),
    { codigo: '23514', constraint: 'cnpjs_grupo_cnpj_14_digitos' })
}))

test('loja nova do grupo de 1 CNPJ ganha o CNPJ do grupo e tipo loja', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Loja', cnpj: DIGITOS_A })
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  const [loja] = await linhas(tx, sql`select cnpj_grupo_id, tipo from lojas where id = ${base.lojaId}`)
  assert.deepEqual(loja, { cnpj_grupo_id: cnpjId, tipo: 'loja' })
}))

test('grupo com 2 CNPJs: loja nova sem CNPJ escolhido é recusada (o banco não chuta)', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Dois', cnpj: DIGITOS_A })
  await tx.execute(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${DIGITOS_B})`)
  await recusado(tx, sp => semearLoja(sp, base.grupoId, 'Sem CNPJ'),
    { codigo: '23514', constraint: 'lojas_cnpj_por_tipo_check' })
}))

test('CD não tem CNPJ: sem CNPJ passa; com CNPJ do grupo é recusado', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Cd', cnpj: DIGITOS_A })
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  const cdId = await idDoInsert(tx, sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo)
    values ('CD', 'C', 'R', ${base.grupoId}, 'cd') returning id`)
  const [cd] = await linhas(tx, sql`select cnpj_grupo_id, tipo from lojas where id = ${cdId}`)
  assert.deepEqual(cd, { cnpj_grupo_id: null, tipo: 'cd' })
  await recusado(tx, sp => sp.execute(sql`insert into lojas (nome, cidade, endereco, grupo_id, tipo, cnpj_grupo_id)
    values ('CD2', 'C', 'R', ${base.grupoId}, 'cd', ${cnpjId})`),
  { codigo: '23514', constraint: 'lojas_cnpj_por_tipo_check' })
}))

test('moto sem grupo de entrada informado ganha o CNPJ do grupo de entrada da loja', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Moto', cnpj: DIGITOS_A })
  const modeloId = await semearModelo(tx, `${PREFIXO} Moto`)
  const motoId = await semearMoto(tx, base.lojaId, modeloId, null, 'implicito')
  const [moto] = await linhas(tx, sql`select grupo_entrada_id, cnpj_entrada_id from motos where id = ${motoId}`)
  assert.deepEqual(moto, { grupo_entrada_id: base.grupoId, cnpj_entrada_id: await cnpjIdDoGrupo(tx, base.grupoId) })
}))

test('moto com grupo de entrada de outro grupo da Conta leva o CNPJ desse grupo, não o da loja', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Entrada', cnpj: DIGITOS_A })
  const outro = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Outro', cnpj: DIGITOS_B })
  const modeloId = await semearModelo(tx, `${PREFIXO} Entrada`)
  const comEntradaExplicita = await semearMoto(tx, outro.lojaId, modeloId, base.grupoId, 'explicito')
  const [moto] = await linhas(tx, sql`select cnpj_entrada_id from motos where id = ${comEntradaExplicita}`)
  assert.equal(moto.cnpj_entrada_id, await cnpjIdDoGrupo(tx, base.grupoId))
}))

test('loja com CNPJ de outro grupo é recusada, na mesma Conta e em outra Conta (pedido forjado)', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Forja', cnpj: DIGITOS_A })
  const irmao = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Irmao', cnpj: DIGITOS_B })
  const outraConta = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Alheia', cnpj: DIGITOS_C })
  const cnpjDoIrmao = await cnpjIdDoGrupo(tx, irmao.grupoId)
  const cnpjDaAlheia = await cnpjIdDoGrupo(tx, outraConta.grupoId)
  const esperado = { codigo: '23503', constraint: 'lojas_cnpj_grupo_fkey' }
  await recusado(tx, sp => sp.execute(sql`update lojas set cnpj_grupo_id = ${cnpjDoIrmao} where id = ${base.lojaId}`), esperado)
  await recusado(tx, sp => sp.execute(sql`update lojas set cnpj_grupo_id = ${cnpjDaAlheia} where id = ${base.lojaId}`), esperado)
  await recusado(tx, sp => sp.execute(sql`insert into lojas (nome, cidade, endereco, grupo_id, cnpj_grupo_id)
    values ('X', 'C', 'R', ${base.grupoId}, ${cnpjDaAlheia})`), esperado)
}))

test('moto com CNPJ de entrada de outro grupo ou de outra Conta é recusada (pedido forjado)', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Forjamoto', cnpj: DIGITOS_A })
  const irmao = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Irmao2', cnpj: DIGITOS_B })
  const outraConta = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Alheia2', cnpj: DIGITOS_C })
  const modeloId = await semearModelo(tx, `${PREFIXO} Forjamoto`)
  const esperado = { codigo: '23503', constraint: 'motos_cnpj_entrada_fkey' }
  for (const alheio of [irmao.grupoId, outraConta.grupoId]) {
    const cnpjAlheio = await cnpjIdDoGrupo(tx, alheio)
    await recusado(tx, sp => sp.execute(sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, grupo_entrada_id, cnpj_entrada_id)
      values (${`${PREFIXO}-forja-${randomUUID()}`}, ${modeloId}, ${base.lojaId}, 'CINZA', 'NF626', ${base.grupoId}, ${cnpjAlheio})`), esperado)
  }
}))

// Conta só as linhas com este CNPJ: o banco é compartilhado pelos arquivos do test:db.
const quantosComCnpj = async (tx: Tx, cnpj: string) => (await linhas(tx, sql`select count(*)::int as n from cnpjs_grupo where cnpj = ${cnpj}`))[0].n as number

test('índice único de CNPJ em cnpjs_grupo (cnpj), sem WHERE', () => emTransacaoDesfeita(async tx => {
  const [indice] = await linhas(tx, sql`select indexdef from pg_indexes where indexname = 'cnpjs_grupo_cnpj_unico'`)
  assert.match(indice.indexdef, /^CREATE UNIQUE INDEX cnpjs_grupo_cnpj_unico ON (public\.)?cnpjs_grupo USING btree \(cnpj\)$/)
}))

test('duas lojas do mesmo grupo no mesmo CNPJ são aceitas', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Lojas', cnpj: DIGITOS_A })
  await semearLoja(tx, base.grupoId, `${PREFIXO} Segunda loja`)
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  assert.equal((await linhas(tx, sql`select count(*)::int as n from lojas where grupo_id = ${base.grupoId} and cnpj_grupo_id = ${cnpjId}`))[0].n, 2)
}))

test('insert em cnpjs_grupo com CNPJ de outro grupo da mesma Conta é recusado, e a linha não entra', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Mesma', cnpj: DIGITOS_A })
  const irmao = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Mesma2', cnpj: DIGITOS_B })
  await recusado(tx, sp => sp.execute(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${irmao.grupoId}, ${DIGITOS_A})`),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
  assert.equal(await quantosComCnpj(tx, DIGITOS_A), 1)
}))

test('insert em cnpjs_grupo com CNPJ de grupo de outra Conta é recusado do mesmo jeito', () => emTransacaoDesfeita(async tx => {
  await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Outra', cnpj: DIGITOS_A })
  const alheia = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Outra2', cnpj: DIGITOS_B })
  await recusado(tx, sp => sp.execute(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${alheia.grupoId}, ${DIGITOS_A})`),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
  assert.equal(await quantosComCnpj(tx, DIGITOS_A), 1)
}))

test('criar grupo com CNPJ de outro grupo: o gatilho recusa, e nem o grupo nem a linha do CNPJ entram', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Criar', cnpj: DIGITOS_A })
  const nome = `${PREFIXO} Criar nova`
  await recusado(tx, sp => sp.execute(sql`insert into grupos (nome, cnpj, conta_id) values (${nome}, ${formatarCpfCnpj(DIGITOS_A)}, ${base.contaId})`),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
  assert.equal((await linhas(tx, sql`select count(*)::int as n from grupos where nome = ${nome}`))[0].n, 0)
  assert.equal(await quantosComCnpj(tx, DIGITOS_A), 1)
}))

test('editar grupo para CNPJ de outro grupo: o banco recusa, e o CNPJ antigo segue em grupos e em cnpjs_grupo', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Trocar', cnpj: DIGITOS_A })
  await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Trocar2', cnpj: DIGITOS_B })
  await recusado(tx, sp => sp.execute(sql`update grupos set cnpj = ${formatarCpfCnpj(DIGITOS_B)} where id = ${base.grupoId}`),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
  assert.deepEqual(await linhas(tx, sql`select g.cnpj as grupo, c.cnpj as linha from grupos g
    join cnpjs_grupo c on c.grupo_id = g.id where g.id = ${base.grupoId}`), [{ grupo: DIGITOS_A, linha: DIGITOS_A }])
}))

test('editar grupo mantendo o próprio CNPJ não conflita com a própria linha', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Propria', cnpj: DIGITOS_A })
  await tx.execute(sql`update grupos set nome = ${`${PREFIXO} renomeado`}, cnpj = ${formatarCpfCnpj(DIGITOS_A)} where id = ${base.grupoId}`)
  assert.equal(await quantosComCnpj(tx, DIGITOS_A), 1)
}))

test('CNPJ com pontuação igual ao de outro grupo é recusado: o espelho grava só os dígitos', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Pontuado', cnpj: DIGITOS_A })
  await recusado(tx, sp => semearGrupo(sp, base.contaId, { prefixo: PREFIXO, nome: 'Pontuado2', cnpj: formatarCpfCnpj(DIGITOS_A) }),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
}))

test('grupo inativo segura o CNPJ nos dois sentidos: novo ativo ou novo inativo com CNPJ de outro é recusado', () => emTransacaoDesfeita(async tx => {
  const inativo = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Inativo', cnpj: DIGITOS_A })
  await tx.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  await recusado(tx, sp => semearGrupo(sp, inativo.contaId, { prefixo: PREFIXO, nome: 'Inativo2', cnpj: DIGITOS_A }),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
  const ativo = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Ativo', cnpj: DIGITOS_B })
  await recusado(tx, sp => sp.execute(sql`insert into grupos (nome, cnpj, conta_id, ativo) values (${`${PREFIXO} Desativado`}, ${DIGITOS_B}, ${ativo.contaId}, false)`),
    { codigo: '23505', constraint: 'cnpjs_grupo_cnpj_unico' })
}))
