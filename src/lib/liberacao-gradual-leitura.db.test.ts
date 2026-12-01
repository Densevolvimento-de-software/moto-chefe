// Teste de banco: o que a tela Liberação gradual lê (#364, B1). A leitura é a de agora, sem a memória de 30 s, e só
// conta como marcado o grupo que a tela lista (ativo, de Conta ativa).
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase } from '@/test/semear-conta'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
let db: Db['db']
let leitura: typeof import('./liberacao-gradual-leitura')
let casca: typeof import('./liberacao-gradual')
let soltarTrava: () => Promise<void>

const CHAVE = 'liberacao_de_teste'
const PREFIXO = 'LIBLEIT'
const T0 = 1_000_000_000_000
type Base = Awaited<ReturnType<typeof semearContaBase>>
let ativo: Base
let outraContaAtiva: Base
let inativo: Base
let contaDesativada: Base

before(async () => {
  ;({ db } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  leitura = await import('./liberacao-gradual-leitura')
  casca = await import('./liberacao-gradual')
  const semear = (nome: string, cnpj: string) => db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome, cnpj }))
  ativo = await semear('Ativo', '00000000000333')
  outraContaAtiva = await semear('OutraConta', '00000000000666')
  inativo = await semear('Inativo', '00000000000444')
  contaDesativada = await semear('Desativada', '00000000000555')
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  await db.execute(sql`update contas set desativada_em = now() where id = ${contaDesativada.contaId}`)
})

// Chaves de sobra deste arquivo: prefixo próprio, para não apagar as de outro arquivo que roda em paralelo.
const SOBRA = 'sobra_leitura_'
async function limpar() {
  await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE} or chave like ${SOBRA + '%'}`)
  casca.zerarMemoriaDasLiberacoes()
}
beforeEach(limpar)

after(async () => {
  await limpar()
  await apagarContasSemeadas(db, { contaIds: [ativo.contaId, outraContaAtiva.contaId, inativo.contaId, contaDesativada.contaId], prefixo: PREFIXO })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const funcaoDeTeste = async () => (await leitura.lerTelaDaLiberacao()).funcoes.find(f => f.chave === CHAVE)

test('função da lista do código sem linha no banco aparece desligada, sem grupo marcado', async () => {
  assert.deepEqual(await funcaoDeTeste(), { chave: CHAVE, nome: 'Liberação de teste', estado: 'desligada', idsMarcados: [], diasEmTodos: null })
})

test('só conta como marcado o grupo da lista da tela: ativo e de Conta ativa', async () => {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, 'escolhidos')`)
  for (const b of [ativo, inativo, contaDesativada]) {
    await db.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${CHAVE}, ${b.grupoId})`)
  }
  const { funcoes } = await leitura.lerTelaDaLiberacao()
  const f = funcoes.find(x => x.chave === CHAVE)
  assert.equal(f?.estado, 'escolhidos')
  assert.deepEqual(f?.idsMarcados, [ativo.grupoId])
})

test('lê o estado de agora: uma mudança no banco aparece na hora, mesmo com a memória de 30 s já cheia', async () => {
  assert.equal(await casca.liberadaParaGrupo(CHAVE, ativo.grupoId, T0), false)
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, 'todos')`)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, ativo.grupoId, T0), false, 'a memória ainda serve o estado de antes')
  assert.equal((await funcaoDeTeste())?.estado, 'todos')
})

test('a lista de grupos traz o nome do grupo e da Conta, de todas as Contas; grupo inativo e Conta desativada ficam fora', async () => {
  const { grupos } = await leitura.lerTelaDaLiberacao()
  const meus = grupos.filter(g => [ativo, outraContaAtiva, inativo, contaDesativada].some(b => b.grupoId === g.id))
  assert.deepEqual(
    meus.map(g => [g.id, g.nome, g.contaId, g.contaNome]).sort(),
    [
      [ativo.grupoId, `${PREFIXO} Ativo`, ativo.contaId, `${PREFIXO} Ativo`],
      [outraContaAtiva.grupoId, `${PREFIXO} OutraConta`, outraContaAtiva.contaId, `${PREFIXO} OutraConta`],
    ].sort(),
  )
})

test('a lista de grupos sai ordenada por Conta e depois por grupo', async () => {
  const { grupos } = await leitura.lerTelaDaLiberacao()
  const posicao = (id: string) => grupos.findIndex(g => g.id === id)
  assert.ok(posicao(ativo.grupoId) >= 0 && posicao(outraContaAtiva.grupoId) >= 0)
  assert.ok(posicao(ativo.grupoId) < posicao(outraContaAtiva.grupoId), 'a Conta "Ativo" vem antes da "OutraConta"')
})

// ---- #365: dias em "todos" e funções que saíram do código ----
test('função em "todos": os dias contam do "desde", em dias de Brasília', async () => {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado, desde) values (${CHAVE}, 'todos', now() - interval '12 days')`)
  assert.equal((await funcaoDeTeste())?.diasEmTodos, 12)
})

test('função desligada ou em grupos escolhidos não tem contagem, mesmo com "desde" antigo', async () => {
  for (const estado of ['desligada', 'escolhidos']) {
    await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE}`)
    await db.execute(sql`insert into liberacoes_gradual (chave, estado, desde) values (${CHAVE}, ${estado}, now() - interval '12 days')`)
    assert.equal((await funcaoDeTeste())?.diasEmTodos, null, estado)
  }
})

test('sobras: a linha do banco que a lista do código não tem aparece com nome legível; a da lista nunca', async () => {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, 'todos'), (${SOBRA + 'b_revisao'}, 'todos'), (${SOBRA + 'a_parcelas'}, 'desligada')`)
  const { sobras } = await leitura.lerTelaDaLiberacao()
  const minhas = sobras.filter(s => s.chave.startsWith(SOBRA))
  assert.deepEqual(minhas, [
    { chave: `${SOBRA}a_parcelas`, nome: 'Sobra leitura a parcelas' },
    { chave: `${SOBRA}b_revisao`, nome: 'Sobra leitura b revisao' },
  ])
  assert.equal(sobras.some(s => s.chave === CHAVE), false)
})

test('a sobra não entra na decisão: a função da lista segue respondendo igual', async () => {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, 'todos'), (${SOBRA + 'x'}, 'todos')`)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, ativo.grupoId, T0), true)
})

test('sobra com grupos marcados aparece uma vez só, não uma por grupo', async () => {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${SOBRA + 'com_grupos'}, 'escolhidos')`)
  for (const b of [ativo, outraContaAtiva]) {
    await db.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${SOBRA + 'com_grupos'}, ${b.grupoId})`)
  }
  const { sobras } = await leitura.lerTelaDaLiberacao()
  assert.equal(sobras.filter(s => s.chave === SOBRA + 'com_grupos').length, 1)
})
