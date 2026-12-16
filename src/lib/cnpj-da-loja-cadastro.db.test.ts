// Teste de banco (#632, PR2): o ponto só da escrita do CNPJ da loja. Postgres descartável, sem mock. Cada cenário
// roda numa transação desfeita, como a transação de quem chama (criarLoja); só a corrida grava de verdade, por ser
// a única que precisa de uma 2ª sessão vendo o commit.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, cnpjDoId, cnpjIdDoGrupo, idDoInsert, semearContaBase, semearContaVazia, semearDoisCnpjs, semearGrupo, semearLoja, semearSegundoCnpj } from '@/test/semear-conta'
import { novoEsperando, sessaoQueSegura } from '@/test/corrida'
import { formatarCpfCnpj } from '@/lib/documento'
import { RecusaUsuario } from '@/lib/resultado-action'
import { copiarCnpjUnicoParaOGrupo, criarCnpjDoGrupo, editarCnpjDoGrupo } from './cnpj-da-loja-cadastro'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let cnpjDaLoja: typeof import('@/lib/grupo')['cnpjDaLoja']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ cnpjDaLoja } = await import('@/lib/grupo'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const PREFIXO = 'CL632'

// Frases aprovadas no protótipo (TEXTOS.md). Escritas aqui por extenso: se o texto mudar, o teste avisa.
const FRASE_INVALIDO = 'O CNPJ não é válido. Confira os números.'
const FRASE_OUTRO_GRUPO = 'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.'
const FRASE_JA_E_DO_GRUPO = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

type Exec = Pick<Tx, 'execute'>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (exec: Exec, q: ReturnType<typeof sql>) => ((await exec.execute(q)) as unknown as { rows: any[] }).rows

// A frase que a tela mostra: RecusaUsuario com este texto, nem erro cru do banco nem outra recusa.
const recusa = (frase: string) => (e: unknown) => {
  assert.ok(e instanceof RecusaUsuario, `esperava RecusaUsuario, veio ${e}`)
  assert.equal(e.message, frase)
  return true
}

const dadosDe = (cnpj: string) => ({
  cnpj, razaoSocial: 'EMPRESA NOVA LTDA', enderecoSede: 'Rua Nova, 10', cidadeSede: 'Cidade Nova', comarcaForo: 'Comarca Nova',
  emailContador: 'contador@teste.invalid',
})
// Os mesmos 6 campos como saem do banco; `grupos` e `cnpjs_grupo` guardam com os mesmos nomes de coluna.
const gravadoDe = (cnpj: string) => ({
  cnpj, razao_social: 'EMPRESA NOVA LTDA', endereco_sede: 'Rua Nova, 10', cidade_sede: 'Cidade Nova', comarca_foro: 'Comarca Nova',
  email_contador: 'contador@teste.invalid',
})

const CAMPOS = sql`cnpj, razao_social, endereco_sede, cidade_sede, comarca_foro, email_contador`
const doCnpj = (exec: Exec, grupoId: string) => linhas(exec, sql`select ${CAMPOS} from cnpjs_grupo where grupo_id = ${grupoId} order by cnpj`)
const doGrupo = (exec: Exec, grupoId: string) => linhas(exec, sql`select ${CAMPOS} from grupos where id = ${grupoId}`)

async function grupoSemCnpj(tx: Tx) {
  const contaId = await semearContaVazia(tx, { prefixo: PREFIXO, nome: `Sem ${randomUUID()}` })
  return idDoInsert(tx, sql`insert into grupos (nome, cnpj, conta_id) values (${`${PREFIXO} Sem CNPJ ${randomUUID()}`}, null, ${contaId}) returning id`)
}

test('grupo sem CNPJ: cria a linha com os 6 campos (CNPJ só com dígitos) e o grupo recebe os mesmos 6', () => emTransacaoDesfeita(async tx => {
  const grupoId = await grupoSemCnpj(tx)
  const cnpj = cnpjDeTeste()

  const id = await criarCnpjDoGrupo(tx, grupoId, dadosDe(formatarCpfCnpj(cnpj)))

  assert.deepEqual(await linhas(tx, sql`select id from cnpjs_grupo where grupo_id = ${grupoId}`), [{ id }])
  assert.deepEqual(await doCnpj(tx, grupoId), [gravadoDe(cnpj)])
  assert.deepEqual(await doGrupo(tx, grupoId), [gravadoDe(cnpj)])
}))

test('grupo com 1 CNPJ: o 2º CNPJ entra na própria linha e o grupo não muda', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Dois ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const doGrupoAntes = await doGrupo(tx, base.grupoId)
  const primeiro = (await doCnpj(tx, base.grupoId))[0]
  const cnpj = cnpjDeTeste()

  await criarCnpjDoGrupo(tx, base.grupoId, dadosDe(cnpj))

  const gravadas = await doCnpj(tx, base.grupoId)
  assert.deepEqual(gravadas.map(l => l.cnpj).sort(), [primeiro.cnpj, cnpj].sort())
  assert.deepEqual(gravadas.find(l => l.cnpj === cnpj), gravadoDe(cnpj))
  assert.deepEqual(await doGrupo(tx, base.grupoId), doGrupoAntes)
}))

test('CNPJ com dígito verificador errado, com menos de 14 números ou repetido é recusado com a frase, e nada grava', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Invalido ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const cnpjsAntes = await doCnpj(tx, base.grupoId)
  const grupoAntes = await doGrupo(tx, base.grupoId)
  // 11222333000181 tem dígito verificador válido; com o último dígito trocado, não.
  for (const cnpj of ['11222333000182', '1122233300018', '11111111111111', 'sem números', '']) {
    await assert.rejects(criarCnpjDoGrupo(tx, base.grupoId, dadosDe(cnpj)), recusa(FRASE_INVALIDO), cnpj)
  }
  assert.deepEqual(await doCnpj(tx, base.grupoId), cnpjsAntes)
  assert.deepEqual(await doGrupo(tx, base.grupoId), grupoAntes)
}))

test('CNPJ de outro grupo, da mesma Conta ou de outra: a mesma frase, sem dizer de quem é, e nada grava', () => emTransacaoDesfeita(async tx => {
  const a = await semearContaBase(tx, { prefixo: PREFIXO, nome: `A ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const irmao = await semearGrupo(tx, a.contaId, { prefixo: PREFIXO, nome: `Irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const b = await semearContaBase(tx, { prefixo: PREFIXO, nome: `B ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const doIrmao = await cnpjDoId(tx, await cnpjIdDoGrupo(tx, irmao.grupoId))
  const doB = await cnpjDoId(tx, await cnpjIdDoGrupo(tx, b.grupoId))
  const cnpjsAntes = await doCnpj(tx, a.grupoId)
  const grupoAntes = await doGrupo(tx, a.grupoId)

  await assert.rejects(criarCnpjDoGrupo(tx, a.grupoId, dadosDe(doIrmao)), recusa(FRASE_OUTRO_GRUPO))
  await assert.rejects(criarCnpjDoGrupo(tx, a.grupoId, dadosDe(formatarCpfCnpj(doB))), recusa(FRASE_OUTRO_GRUPO))

  assert.deepEqual(await doCnpj(tx, a.grupoId), cnpjsAntes)
  assert.deepEqual(await doGrupo(tx, a.grupoId), grupoAntes)
}))

test('CNPJ que já é do próprio grupo, digitado como novo: frase própria, e nada grava', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Proprio ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const doProprio = await cnpjDoId(tx, await cnpjIdDoGrupo(tx, base.grupoId))
  const cnpjsAntes = await doCnpj(tx, base.grupoId)
  const grupoAntes = await doGrupo(tx, base.grupoId)

  await assert.rejects(criarCnpjDoGrupo(tx, base.grupoId, dadosDe(formatarCpfCnpj(doProprio))), recusa(FRASE_JA_E_DO_GRUPO))

  assert.deepEqual(await doCnpj(tx, base.grupoId), cnpjsAntes)
  assert.deepEqual(await doGrupo(tx, base.grupoId), grupoAntes)
}))

// Outra sessão grava o mesmo CNPJ em outro grupo e ainda não confirmou: o insert espera por ela. Quando ela confirma, a frase
// sai igual à do caso sem corrida, sem erro 23505 cru.
test('CNPJ que outra sessão está gravando em outro grupo agora: a frase, sem erro cru, e nada grava', async () => {
  const alvo = await semearContaBase(db, { prefixo: PREFIXO, nome: `Alvo ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const outro = await semearContaBase(db, { prefixo: PREFIXO, nome: `Outro ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const disputado = cnpjDeTeste()
  const cnpjsAntes = await doCnpj(db, alvo.grupoId)
  const grupoAntes = await doGrupo(db, alvo.grupoId)
  const outra = await sessaoQueSegura(url)
  try {
    await outra.travar('insert into cnpjs_grupo (grupo_id, cnpj) values ($1, $2)', [outro.grupoId, disputado])
    const nossa = db.transaction(tx => criarCnpjDoGrupo(tx, alvo.grupoId, dadosDe(disputado))).then(() => null, (e: unknown) => e)
    await novoEsperando(outra, [outra.pid])
    await outra.soltar()
    recusa(FRASE_OUTRO_GRUPO)(await nossa)
  } finally {
    await outra.fim()
  }
  assert.deepEqual(await doCnpj(db, alvo.grupoId), cnpjsAntes)
  assert.deepEqual(await doGrupo(db, alvo.grupoId), grupoAntes)
})

// O mesmo, com a outra sessão gravando o CNPJ no PRÓPRIO grupo: a frase é a de "já é deste grupo". O que ela gravou fica; a nossa
// tentativa não grava nada.
test('CNPJ que outra sessão está gravando neste mesmo grupo agora: a frase de CNPJ já do grupo, sem erro cru', async () => {
  const alvo = await semearContaBase(db, { prefixo: PREFIXO, nome: `Mesmo ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const disputado = cnpjDeTeste()
  const cnpjsAntes = await doCnpj(db, alvo.grupoId)
  const outra = await sessaoQueSegura(url)
  try {
    await outra.travar('insert into cnpjs_grupo (grupo_id, cnpj) values ($1, $2)', [alvo.grupoId, disputado])
    const nossa = db.transaction(tx => criarCnpjDoGrupo(tx, alvo.grupoId, dadosDe(disputado))).then(() => null, (e: unknown) => e)
    await novoEsperando(outra, [outra.pid])
    await outra.soltar()
    recusa(FRASE_JA_E_DO_GRUPO)(await nossa)
  } finally {
    await outra.fim()
  }
  assert.deepEqual((await doCnpj(db, alvo.grupoId)).map(l => l.cnpj).sort(), [...cnpjsAntes.map(l => l.cnpj), disputado].sort())
})

test('copiar o CNPJ único para o grupo leva o que a linha tem agora; com 2 CNPJs, o grupo fica como está', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Copia ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const cnpj = await cnpjDoId(tx, await cnpjIdDoGrupo(tx, base.grupoId))
  await tx.execute(sql`update cnpjs_grupo set razao_social = 'RAZAO CORRIGIDA', email_contador = 'novo@teste.invalid' where grupo_id = ${base.grupoId}`)

  await copiarCnpjUnicoParaOGrupo(tx, base.grupoId)

  assert.deepEqual(await doGrupo(tx, base.grupoId), [{
    cnpj, razao_social: 'RAZAO CORRIGIDA', endereco_sede: null, cidade_sede: null, comarca_foro: null, email_contador: 'novo@teste.invalid',
  }])

  await semearSegundoCnpj(tx, base.grupoId)
  await tx.execute(sql`update cnpjs_grupo set razao_social = 'OUTRA RAZAO' where grupo_id = ${base.grupoId}`)
  const grupoAntes = await doGrupo(tx, base.grupoId)
  await copiarCnpjUnicoParaOGrupo(tx, base.grupoId)
  assert.deepEqual(await doGrupo(tx, base.grupoId), grupoAntes)
}))

// ─── #632 (PR3): corrigir os dados de um CNPJ que o grupo já tem ──────────────────────────────────────────────────────
// Só os 5 dados da empresa; o número não muda (Q5). Como em criarCnpjDoGrupo, quem chama já trancou a linha do grupo.
const FRASE_NAO_ENCONTRADO = 'CNPJ não encontrado neste grupo.'
const corrigido = {
  razaoSocial: 'EMPRESA CORRIGIDA LTDA', enderecoSede: 'Rua Corrigida, 20', cidadeSede: 'Cidade Corrigida', comarcaForo: 'Comarca Corrigida',
  emailContador: 'corrigido@teste.invalid',
}
// Os mesmos 5 campos como saem do banco.
const corrigidoNoBanco = {
  razao_social: 'EMPRESA CORRIGIDA LTDA', endereco_sede: 'Rua Corrigida, 20', cidade_sede: 'Cidade Corrigida', comarca_foro: 'Comarca Corrigida',
  email_contador: 'corrigido@teste.invalid',
}
const linhaDoCnpj = async (exec: Exec, id: string) => (await linhas(exec, sql`select ${CAMPOS} from cnpjs_grupo where id = ${id}`))[0]

// C6
test('grupo com 2 CNPJs: corrigir um muda só a linha dele (o número fica), vale para as lojas dele, e o outro CNPJ e o grupo ficam como estão', () => emTransacaoDesfeita(async tx => {
  const g = await semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: `Corrige ${randomUUID()}` })
  const outraLojaDeA = await semearLoja(tx, g.grupoId, `Loja ${PREFIXO} A2 ${randomUUID()}`, g.cnpjAId)
  const antesDeB = await linhaDoCnpj(tx, g.cnpjBId)
  const grupoAntes = await doGrupo(tx, g.grupoId)

  await editarCnpjDoGrupo(tx, g.grupoId, g.cnpjAId, corrigido)

  assert.deepEqual(await linhaDoCnpj(tx, g.cnpjAId), { cnpj: g.cnpjA, ...corrigidoNoBanco })
  assert.deepEqual(await linhaDoCnpj(tx, g.cnpjBId), antesDeB)
  assert.deepEqual(await doGrupo(tx, g.grupoId), grupoAntes)
  // Quem lê pela loja (contrato, comprovantes) vê a empresa corrigida nas duas lojas do CNPJ A, e a de sempre na do CNPJ B.
  const razaoDa = async (lojaId: string) => (await cnpjDaLoja(g.contaId, lojaId, tx))?.razaoSocial
  assert.deepEqual([await razaoDa(g.lojaId), await razaoDa(outraLojaDeA), await razaoDa(g.lojaBId)], ['EMPRESA CORRIGIDA LTDA', 'EMPRESA CORRIGIDA LTDA', 'EMPRESA B'])
}))

test('grupo com 1 CNPJ: corrigir os dados leva os mesmos 5 campos para o grupo (escrita dupla), com o número como estava', () => emTransacaoDesfeita(async tx => {
  const base = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Unico ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const cnpjId = await cnpjIdDoGrupo(tx, base.grupoId)
  const cnpj = await cnpjDoId(tx, cnpjId)

  await editarCnpjDoGrupo(tx, base.grupoId, cnpjId, corrigido)

  assert.deepEqual(await doCnpj(tx, base.grupoId), [{ cnpj, ...corrigidoNoBanco }])
  assert.deepEqual(await doGrupo(tx, base.grupoId), [{ cnpj, ...corrigidoNoBanco }])
}))

// C10: CNPJ que não é do grupo pedido. Da mesma Conta, de outra, inexistente ou nem um id: a mesma frase, e nada grava.
test('CNPJ de outro grupo (da mesma Conta ou de outra), inexistente ou nem um id: a mesma frase, e nada grava, nem no outro grupo', () => emTransacaoDesfeita(async tx => {
  const a = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Alvo ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const irmao = await semearGrupo(tx, a.contaId, { prefixo: PREFIXO, nome: `Irmao ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const b = await semearContaBase(tx, { prefixo: PREFIXO, nome: `Outra ${randomUUID()}`, cnpj: cnpjDeTeste() })
  const fotoDe = async (...grupoIds: string[]) => Promise.all(grupoIds.map(async id => [await doCnpj(tx, id), await doGrupo(tx, id)]))
  const antes = await fotoDe(a.grupoId, irmao.grupoId, b.grupoId)

  for (const cnpjGrupoId of [await cnpjIdDoGrupo(tx, irmao.grupoId), await cnpjIdDoGrupo(tx, b.grupoId), randomUUID(), 'nao-e-um-id', '']) {
    await assert.rejects(editarCnpjDoGrupo(tx, a.grupoId, cnpjGrupoId, corrigido), recusa(FRASE_NAO_ENCONTRADO), cnpjGrupoId)
  }

  assert.deepEqual(await fotoDe(a.grupoId, irmao.grupoId, b.grupoId), antes)
}))
