// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: `npm run test:db:local -- --manter`, depois `DATABASE_URL=<url> TEST_DATABASE_URL=<url> npm run test:db`.
// CNPJs do grupo (#626, ADR-0026): triggers de preenchimento e travas do banco. As leituras por Conta
// ficam em grupo-cnpjs-leitura.db.test.ts.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { idDoInsert, semearContaBase, semearContaVazia, semearGrupo, semearLoja, semearModelo } from '@/test/semear-conta'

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
const CNPJ_A = '11.111.111/0001-11'
const DIGITOS_A = '11111111000111'
const DIGITOS_B = '22222222000122'
const DIGITOS_C = '33333333000133'

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// Savepoint: a recusa do banco fica dentro dele e a transação externa segue usável.
async function recusado(tx: Tx, fn: (sp: Tx) => Promise<unknown>, esperado: { codigo: string; constraint: string }) {
  await assert.rejects(tx.transaction(fn), (e: unknown) => {
    const causa = (e as { cause?: { code?: string; constraint?: string } }).cause
    return causa?.code === esperado.codigo && causa?.constraint === esperado.constraint
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows
const cnpjIdDoGrupo = async (tx: Tx, grupoId: string) =>
  (await linhas(tx, sql`select id from cnpjs_grupo where grupo_id = ${grupoId}`))[0].id as string

async function semearMoto(tx: Tx, lojaId: string, modeloId: string, grupoEntradaId: string | null, sufixo: string) {
  return idDoInsert(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, grupo_entrada_id)
    values (${`${PREFIXO}-${sufixo}-${randomUUID()}`}, ${modeloId}, ${lojaId}, 'CINZA', 'NF626', ${grupoEntradaId}) returning id`)
}

test('grupo novo nasce com 1 CNPJ do grupo: só dígitos e os dados do cadastro', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'Cadastro' })
  const grupoId = await idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador)
    values ('G', ${CNPJ_A}, ${contaId}, 'Razão', 'Rua 1', 'Cidade', 'Comarca', 'contador@teste.invalid') returning id`)
  const [linha] = await linhas(tx, sql`select cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo
    from cnpjs_grupo where grupo_id = ${grupoId}`)
  assert.deepEqual(linha, {
    cnpj: DIGITOS_A, razao_social: 'Razão', endereco_sede: 'Rua 1', cidade_sede: 'Cidade',
    comarca_foro: 'Comarca', email_contador: 'contador@teste.invalid', ativo: true,
  })
}))

test('editar CNPJ, razão, sede, comarca, e-mail e situação do grupo, num UPDATE, acompanha a linha do CNPJ do grupo', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Edita', cnpj: CNPJ_A })
  await tx.execute(sql`update grupos set cnpj = '22.222.222/0001-22', razao_social = 'Nova', endereco_sede = 'Rua 2',
    cidade_sede = 'Nova Cidade', comarca_foro = 'Nova Comarca', email_contador = 'novo@teste.invalid', ativo = false
    where id = ${base.grupoId}`)
  const [linha] = await linhas(tx, sql`select cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador, ativo
    from cnpjs_grupo where grupo_id = ${base.grupoId}`)
  assert.deepEqual(linha, {
    cnpj: DIGITOS_B, razao_social: 'Nova', endereco_sede: 'Rua 2', cidade_sede: 'Nova Cidade',
    comarca_foro: 'Nova Comarca', email_contador: 'novo@teste.invalid', ativo: false,
  })
}))

test('mesmo CNPJ duas vezes no mesmo grupo é recusado pelo banco', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Repete', cnpj: CNPJ_A })
  await recusado(tx, sp => sp.execute(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${DIGITOS_A})`),
    { codigo: '23505', constraint: 'cnpjs_grupo_grupo_cnpj_key' })
}))

test('CNPJ com 13 números não entra no grupo, nem no cadastro nem na edição', () => emTransacaoDesfeita(async tx => {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: 'Treze' })
  await recusado(tx, sp => sp.execute(sql`insert into grupos (nome, cnpj, conta_id) values ('X', '1111111100011', ${contaId})`),
    { codigo: '23514', constraint: 'cnpjs_grupo_cnpj_14_digitos' })
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Treze2', cnpj: CNPJ_A })
  await recusado(tx, sp => sp.execute(sql`update grupos set cnpj = '1111111100011' where id = ${base.grupoId}`),
    { codigo: '23514', constraint: 'cnpjs_grupo_cnpj_14_digitos' })
}))

test('loja nova do grupo de 1 CNPJ ganha o CNPJ do grupo e tipo loja', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Loja', cnpj: CNPJ_A })
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  const [loja] = await linhas(tx, sql`select cnpj_grupo_id, tipo from lojas where id = ${base.lojaId}`)
  assert.deepEqual(loja, { cnpj_grupo_id: cnpjId, tipo: 'loja' })
}))

test('grupo com 2 CNPJs: loja nova sem CNPJ escolhido é recusada (o banco não chuta)', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Dois', cnpj: CNPJ_A })
  await tx.execute(sql`insert into cnpjs_grupo (grupo_id, cnpj) values (${base.grupoId}, ${DIGITOS_B})`)
  await recusado(tx, sp => semearLoja(sp, base.grupoId, 'Sem CNPJ'),
    { codigo: '23514', constraint: 'lojas_cnpj_por_tipo_check' })
}))

test('CD não tem CNPJ: sem CNPJ passa; com CNPJ do grupo é recusado', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Cd', cnpj: CNPJ_A })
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
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Moto', cnpj: CNPJ_A })
  const modeloId = await semearModelo(tx, `${PREFIXO} Moto`)
  const motoId = await semearMoto(tx, base.lojaId, modeloId, null, 'implicito')
  const [moto] = await linhas(tx, sql`select grupo_entrada_id, cnpj_entrada_id from motos where id = ${motoId}`)
  assert.deepEqual(moto, { grupo_entrada_id: base.grupoId, cnpj_entrada_id: await cnpjIdDoGrupo(tx, base.grupoId) })
}))

test('moto com grupo de entrada de outro grupo da Conta leva o CNPJ desse grupo, não o da loja', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Entrada', cnpj: CNPJ_A })
  const outro = await semearGrupo(tx, base.contaId, { prefixo: PREFIXO, nome: 'Outro', cnpj: DIGITOS_B })
  const modeloId = await semearModelo(tx, `${PREFIXO} Entrada`)
  const comEntradaExplicita = await semearMoto(tx, outro.lojaId, modeloId, base.grupoId, 'explicito')
  const [moto] = await linhas(tx, sql`select cnpj_entrada_id from motos where id = ${comEntradaExplicita}`)
  assert.equal(moto.cnpj_entrada_id, await cnpjIdDoGrupo(tx, base.grupoId))
}))

test('loja com CNPJ de outro grupo é recusada, na mesma Conta e em outra Conta (pedido forjado)', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Forja', cnpj: CNPJ_A })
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
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Forjamoto', cnpj: CNPJ_A })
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
