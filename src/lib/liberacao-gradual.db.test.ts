// Teste de banco da Liberação gradual (#361): leitura do estado no Postgres descartável, memória de 30 s
// e grupo apagado. Só a leitura é testada aqui; a gravação é da #364.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearGrupo } from '@/test/semear-conta'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import type { ChaveLiberacao } from './liberacao-gradual-lista'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Casca = typeof import('./liberacao-gradual')
let db: Db['db']
let execRows: Db['execRows']
let casca: Casca
let soltarTrava: () => Promise<void>

const CHAVE: ChaveLiberacao = 'liberacao_de_teste'
const ORFA = 'chave_removida'
const PREFIXO = 'LIBGRAD'
const T0 = 1_000_000_000_000
type Base = Awaited<ReturnType<typeof semearContaBase>>
let contaA: Base
let contaB: Base

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  // A #364 grava a mesma chave de teste em outro arquivo: um espera o outro terminar.
  soltarTrava = await travarChaveDeTeste()
  casca = await import('./liberacao-gradual')
  // Antes de qualquer limpeza ou gravação deste arquivo: a migração 0214 não pode ter ligado a chave de teste.
  const [antes] = await execRows(sql`select
    (select count(*) from liberacoes_gradual where chave = ${CHAVE})::int as liberacoes,
    (select count(*) from liberacoes_gradual_grupos where chave = ${CHAVE})::int as grupos`)
  assert.deepEqual([antes.liberacoes, antes.grupos], [0, 0], 'a migração 0214 não liga nem vincula grupo à chave de teste')
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000111' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000222' }))
})

// Só o que este teste grava: a chave de teste e a órfã. O cascade leva os grupos escolhidos junto.
async function limpar() {
  await db.execute(sql`delete from liberacoes_gradual where chave in (${CHAVE}, ${ORFA})`)
  casca.zerarMemoriaDasLiberacoes()
}
beforeEach(limpar)

// Grava direto no banco: a gravação pela tela é da #364.
async function gravar(estado: string, escolhidos: string[] = [], chave: string = CHAVE) {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${chave}, ${estado})
    on conflict (chave) do update set estado = excluded.estado, desde = now()`)
  await db.execute(sql`delete from liberacoes_gradual_grupos where chave = ${chave}`)
  for (const grupoId of escolhidos) {
    await db.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${chave}, ${grupoId})`)
  }
}

test('sem linha no banco, a liberação vale desligada para os dois grupos', async () => {
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaB.grupoId, T0), false)
})

test('escolhidos: o grupo da lista vê; o grupo de outra Conta, fora da lista, não vê', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), true)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaB.grupoId, T0), false)
})

test('todos: vale para o grupo de hoje e para o grupo criado depois', async () => {
  await gravar('todos')
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), true)
  const novo = await db.transaction(tx => semearGrupo(tx, contaA.contaId, { prefixo: PREFIXO, nome: 'Novo', cnpj: '00000000000333' }))
  assert.equal(await casca.liberadaParaGrupo(CHAVE, novo.grupoId, T0), true)
})

test('lerLinhasDoBanco: uma consulta com o "desde" e com a chave fora da lista; lerLinhas segue ignorando a de fora', async () => {
  await gravar('escolhidos', [contaA.grupoId, contaB.grupoId])
  await gravar('todos', [], ORFA)
  await db.execute(sql`update liberacoes_gradual set desde = now() - interval '5 days' where chave = ${ORFA}`)
  const linhas = (await casca.lerLinhasDoBanco(db)).filter(l => [CHAVE, ORFA].includes(l.chave))
  assert.deepEqual(
    linhas.map(l => [l.chave, l.estado, l.grupoId]).sort(),
    [[CHAVE, 'escolhidos', contaA.grupoId], [CHAVE, 'escolhidos', contaB.grupoId], [ORFA, 'todos', null]].sort(),
  )
  const orfa = linhas.find(l => l.chave === ORFA)!
  assert.ok(orfa.desde instanceof Date)
  assert.ok(Date.now() - orfa.desde.getTime() > 4 * 86_400_000, 'o desde é o da linha')
  assert.deepEqual([...(await casca.lerLinhas(db)).keys()], [CHAVE])
  assert.deepEqual((await casca.lerLinhasDoBanco(db, CHAVE)).map(l => l.chave), [CHAVE, CHAVE])
})

test('chave que não está na lista do código é ignorada e não muda a leitura da liberação', async () => {
  await gravar('todos', [], ORFA)
  await gravar('escolhidos', [contaA.grupoId])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), true)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaB.grupoId, T0), false)
})

test('chave fora da lista não compila; em execução, uma chave desconhecida dá desligada', async () => {
  // Prova de tipo: sem o erro de tipo, o npm run type-check acusa esta linha (o @ts-expect-error exige que o erro exista). A execução só confirma que a chave desconhecida dá false.
  // @ts-expect-error chave que não está em LIBERACOES_GRADUAIS
  assert.equal(await casca.liberadaParaGrupo('chave_inventada', contaA.grupoId, T0), false)
})

test('forma por loja: decide pelo grupo da loja informada; loja inexistente não libera', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  assert.equal(await casca.liberadaParaLoja(CHAVE, contaA.lojaId, T0), true)
  assert.equal(await casca.liberadaParaLoja(CHAVE, contaB.lojaId, T0), false)
  assert.equal(await casca.liberadaParaLoja(CHAVE, randomUUID(), T0), false)
})

test('memória de 30 s: dentro da janela vale a leitura anterior; depois, a nova; zerar vale na hora', async () => {
  assert.equal(casca.JANELA_LIBERACOES_MS, 30_000)
  await gravar('escolhidos', [contaA.grupoId])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), true)
  await gravar('desligada', [contaA.grupoId])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0 + 29_000), true)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0 + casca.JANELA_LIBERACOES_MS), false)
  await gravar('todos')
  casca.zerarMemoriaDasLiberacoes()
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0 + casca.JANELA_LIBERACOES_MS), true)
})

test('migração 0214: RLS ligado nas duas tabelas, sem policy e sem privilégio para anon e authenticated', async () => {
  const tabelas = await execRows(sql`select relname, relrowsecurity, coalesce(relacl::text, '') as acl from pg_class
    where relname in ('liberacoes_gradual', 'liberacoes_gradual_grupos') and relkind = 'r' order by relname`)
  assert.deepEqual(tabelas.map(t => [t.relname, t.relrowsecurity]), [['liberacoes_gradual', true], ['liberacoes_gradual_grupos', true]])
  for (const t of tabelas) {
    assert.ok(!String(t.acl).includes('anon='), `${t.relname} dá privilégio a anon`)
    assert.ok(!String(t.acl).includes('authenticated='), `${t.relname} dá privilégio a authenticated`)
  }
  const policies = await execRows(sql`select polrelid::regclass::text as tabela from pg_policy
    where polrelid in ('liberacoes_gradual'::regclass, 'liberacoes_gradual_grupos'::regclass)`)
  assert.equal(policies.length, 0)
})

test('grupo apagado sai da lista de escolhidos; a liberação segue com o estado', async () => {
  const sai = await db.transaction(tx => semearGrupo(tx, contaA.contaId, { prefixo: PREFIXO, nome: 'Sai', cnpj: '00000000000444' }))
  await gravar('escolhidos', [contaA.grupoId, sai.grupoId])
  await db.execute(sql`delete from lojas where grupo_id = ${sai.grupoId}`)
  await db.execute(sql`delete from grupos where id = ${sai.grupoId}`)
  const restam = await execRows(sql`select grupo_id from liberacoes_gradual_grupos where chave = ${CHAVE}`)
  assert.deepEqual(restam.map(r => r.grupo_id), [contaA.grupoId])
  const [linha] = await execRows(sql`select estado from liberacoes_gradual where chave = ${CHAVE}`)
  assert.equal(linha.estado, 'escolhidos')
})

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

// Trava os grupos de liberação até o teste soltar: quem lê esses grupos espera aqui, sem tempo fixo.
// `mudar` roda dentro da transação, antes de soltar, e só aparece para os outros depois do commit.
function travarGrupos(mudar: (tx: Tx) => Promise<void> = async () => {}) {
  let travado!: () => void
  let soltar!: () => void
  const eTravado = new Promise<void>(r => { travado = r })
  const eSoltar = new Promise<void>(r => { soltar = r })
  const fim = db.transaction(async tx => {
    await tx.execute(sql`lock table liberacoes_gradual_grupos in access exclusive mode`)
    await mudar(tx)
    travado()
    await eSoltar
  })
  return { eTravado, soltar, fim }
}

// Espera até uma leitura ficar presa no lock dos grupos. Antes disso, a parte que ela já tinha lido está lida.
async function esperarLeituraPresa() {
  for (let i = 0; i < 2000; i++) {
    const [linha] = await execRows(sql`select count(*)::int as n from pg_stat_activity
      where wait_event_type = 'Lock' and query like '%liberacoes_gradual_grupos%'`)
    if (Number(linha.n) > 0) return
    await new Promise(r => setImmediate(r))
  }
  throw new Error('nenhuma leitura ficou presa no lock dos grupos')
}

test('estado e grupos vêm da mesma leitura: mudança confirmada no meio não aparece pela metade', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  const trava = travarGrupos(async tx => {
    await tx.execute(sql`update liberacoes_gradual set estado = 'todos' where chave = ${CHAVE}`)
    await tx.execute(sql`delete from liberacoes_gradual_grupos where chave = ${CHAVE}`)
  })
  try {
    await trava.eTravado
    const emVoo = casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0)
    await esperarLeituraPresa()
    trava.soltar()
    // Antes da mudança (escolhidos, grupo A) ou depois (todos): as duas respostas são true.
    assert.equal(await emVoo, true)
  } finally {
    trava.soltar()
    await trava.fim
  }
})

test('zerar com leitura em voo: a foto que essa leitura traz depois não volta para a memória', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  const trava = travarGrupos()
  try {
    await trava.eTravado
    const emVoo = casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0)
    casca.zerarMemoriaDasLiberacoes()
    trava.soltar()
    await emVoo
  } finally {
    trava.soltar()
    await trava.fim
  }
  await gravar('desligada', [])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
})

test('erro do banco na releitura: a chamada falha, nada vai para a memória, a seguinte relê', async () => {
  await gravar('desligada')
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
  // A tabela some do banco só durante a releitura: o erro vem do Postgres, sem costura no código.
  const depois = T0 + casca.JANELA_LIBERACOES_MS
  await db.execute(sql`alter table liberacoes_gradual rename to liberacoes_gradual_fora`)
  try {
    await assert.rejects(casca.liberadaParaGrupo(CHAVE, contaA.grupoId, depois))
  } finally {
    await db.execute(sql`alter table liberacoes_gradual_fora rename to liberacoes_gradual`)
  }
  await gravar('todos')
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, depois), true)
})

test('a leitura é sempre a do db: a assinatura pública não aceita transação nem outro executor', async () => {
  // Uma transação com escrita não confirmada, guardada na memória do processo, serviria a foto de um estado que não existe.
  // @ts-expect-error a leitura não recebe executor: o type-check acusa esta linha se o parâmetro voltar
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0, db), false)
})

test('relógio que volta: a foto de um instante futuro é relida, não servida para sempre', async () => {
  await gravar('desligada')
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
  await gravar('todos')
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0 - 60_000), true)
})

after(async () => {
  await limpar()
  await apagarContasSemeadas(db, { contaIds: [contaA.contaId, contaB.contaId], prefixo: PREFIXO })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})
