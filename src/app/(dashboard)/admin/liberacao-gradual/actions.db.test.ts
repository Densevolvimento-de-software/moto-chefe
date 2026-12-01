// Teste de banco: Postgres descartável. Ações da tela Liberação gradual (#364), chamadas direto como o navegador
// faria: só admin_geral grava; pedido forjado (chave fora da lista, estado inválido, grupo inexistente, campos a
// mais) não grava nem registra; a função de decisão responde o estado novo logo depois de gravar.
// Fronteira mockada: o cliente do Supabase (quem está logado) e next/cache. getUsuarioLogado e exigirAdminGeral são
// os reais: o papel vem de uma linha de usuário no banco, como em produção.
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearGrupo, semearUsuario } from '@/test/semear-conta'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

// Quem está logado: o id do usuário no token, ou null (sem login).
let logadoComo: string | null = null
mock.module('@/lib/supabase/server', { namedExports: {
  createClient: async () => ({ auth: { getClaims: async () => ({
    data: logadoComo ? { claims: { sub: logadoComo, app_metadata: {} } } : null,
  }) } }),
} })
mock.module('next/cache', { namedExports: { revalidatePath: () => {}, revalidateTag: () => {} } })

type Db = typeof import('@/lib/db')
let actions: typeof import('./actions')
let casca: typeof import('@/lib/liberacao-gradual')
let db: Db['db']
let execRows: Db['execRows']
let soltarTrava: () => Promise<void>

const CHAVE = 'liberacao_de_teste'
const PREFIXO = 'LIBACT'
const T0 = 1_000_000_000_000
const u = () => randomUUID().slice(0, 8)
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')
type Base = Awaited<ReturnType<typeof semearContaBase>>
let contaA: Base
let contaB: Base
let desativada: Base
const contasSemeadas: string[] = []

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  soltarTrava = await travarChaveDeTeste()
  casca = await import('@/lib/liberacao-gradual')
  actions = await import('./actions')
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: cnpj() }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: cnpj() }))
  desativada = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'D', cnpj: cnpj() }))
  await db.execute(sql`update contas set desativada_em = now() where id = ${desativada.contaId}`)
  contasSemeadas.push(contaA.contaId, contaB.contaId, desativada.contaId)
})

// Chaves de sobra deste arquivo: prefixo próprio, para não apagar as de outro arquivo que roda em paralelo.
const SOBRA = 'sobra_acao_'
async function limpar() {
  await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE} or chave like ${SOBRA + '%'}`)
  casca.zerarMemoriaDasLiberacoes()
}
beforeEach(limpar)

after(async () => {
  await limpar()
  await apagarContasSemeadas(db, { contaIds: contasSemeadas, prefixo: PREFIXO })
  await soltarTrava()
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

const admin = async (rotulo = 'admin') => {
  const id = await semearUsuario(db, contaA, { papel: 'admin_geral', rotulo: `${rotulo}-${u()}`, semLoja: true })
  logadoComo = id
  return id
}
const linhaDe = async () => (await execRows(sql`select estado, desde, alterado_por from liberacoes_gradual where chave = ${CHAVE}`))[0]
const gruposMarcados = async () => (await execRows(sql`select grupo_id from liberacoes_gradual_grupos where chave = ${CHAVE}`)).map(l => String(l.grupo_id)).sort()
const logsDe = (usuarioId: string) =>
  execRows(sql`select tipo, grupo_id, conta_id, detalhe from log_acoes where usuario_id = ${usuarioId} order by criado_em`)
const ok = { ok: true, dados: undefined }
const estado = (e: unknown) => ({ chave: CHAVE, estado: e })
const grupo = (grupoId: string, ligado: boolean) => ({ chave: CHAVE, grupoId, ligado })

const PAPEIS_SEM_PERMISSAO = ['admin_socio', 'admin_rede', 'aux_adm', 'vendedor'] as const

test('papel que não é admin_geral recebe "Sem permissão" nas duas ações, e nada é gravado nem registrado', async () => {
  for (const papel of PAPEIS_SEM_PERMISSAO) {
    const id = await semearUsuario(db, contaA, { papel, rotulo: `sem-${papel}-${u()}` })
    logadoComo = id
    assert.deepEqual(await actions.mudarEstadoAction(estado('todos')), { ok: false, erro: 'Sem permissão' }, papel)
    assert.deepEqual(await actions.alternarGrupoAction(grupo(contaA.grupoId, true)), { ok: false, erro: 'Sem permissão' }, papel)
    assert.equal((await logsDe(id)).length, 0, papel)
  }
  assert.equal(await linhaDe(), undefined)
  assert.deepEqual(await gruposMarcados(), [])
})

test('sem login: a action redireciona para o login, e nada é gravado', async () => {
  logadoComo = null
  await assert.rejects(actions.mudarEstadoAction(estado('todos')), /NEXT_REDIRECT/)
  await assert.rejects(actions.alternarGrupoAction(grupo(contaA.grupoId, true)), /NEXT_REDIRECT/)
  assert.equal(await linhaDe(), undefined)
})

test('pedido forjado de estado: chave fora da lista e estado inválido são recusados, sem gravar nem registrar', async () => {
  const id = await admin()
  assert.deepEqual(await actions.mudarEstadoAction({ chave: 'chave_que_nao_existe', estado: 'todos' }), { ok: false, erro: 'Função não encontrada' })
  for (const e of ['escolhidos', 'qualquer', '', null, 7]) {
    assert.deepEqual(await actions.mudarEstadoAction(estado(e)), { ok: false, erro: 'Estado inválido' }, String(e))
  }
  assert.deepEqual(await actions.mudarEstadoAction(null), { ok: false, erro: 'Pedido inválido' })
  assert.equal(await linhaDe(), undefined)
  assert.equal((await execRows(sql`select 1 from liberacoes_gradual where chave = 'chave_que_nao_existe'`)).length, 0)
  assert.equal((await logsDe(id)).length, 0)
})

test('pedido forjado de grupo: id inexistente, que não é uuid, de grupo inativo e de Conta desativada recebem a mesma frase', async () => {
  const id = await admin()
  const inativo = await db.transaction(tx => semearGrupo(tx, contaA.contaId, { prefixo: PREFIXO, nome: 'Inativo', cnpj: cnpj() }))
  await db.execute(sql`update grupos set ativo = false where id = ${inativo.grupoId}`)
  const frase = { ok: false, erro: 'Grupo não encontrado' }
  for (const g of [randomUUID(), 'abc', inativo.grupoId, desativada.grupoId]) {
    assert.deepEqual(await actions.alternarGrupoAction(grupo(g, true)), frase, g)
  }
  assert.deepEqual(await actions.alternarGrupoAction({ chave: 'chave_que_nao_existe', grupoId: contaA.grupoId, ligado: true }), { ok: false, erro: 'Função não encontrada' })
  assert.equal(await linhaDe(), undefined)
  assert.deepEqual(await gruposMarcados(), [])
  assert.equal((await logsDe(id)).length, 0)
})

test('grupo marcado que depois ficou inativo, ou cuja Conta foi desativada, pode ser desmarcado; marcar continua recusado', async () => {
  const id = await admin()
  const extra = await db.transaction(async tx => ({
    inativo: await semearGrupo(tx, contaA.contaId, { prefixo: PREFIXO, nome: 'InativoDepois', cnpj: cnpj() }),
    outraConta: await semearContaBase(tx, { prefixo: PREFIXO, nome: 'DesativadaDepois', cnpj: cnpj() }),
  }))
  contasSemeadas.push(extra.outraConta.contaId)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(extra.inativo.grupoId, true)), ok)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(extra.outraConta.grupoId, true)), ok)
  await db.execute(sql`update grupos set ativo = false where id = ${extra.inativo.grupoId}`)
  await db.execute(sql`update contas set desativada_em = now() where id = ${extra.outraConta.contaId}`)
  const frase = { ok: false, erro: 'Grupo não encontrado' }
  // Marcar de novo (ou outro grupo parado nesse estado) segue recusado: só desmarcar vale para quem já saiu da lista.
  assert.deepEqual(await actions.alternarGrupoAction(grupo(extra.inativo.grupoId, true)), frase)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(desativada.grupoId, true)), frase)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(extra.inativo.grupoId, false)), ok)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(extra.outraConta.grupoId, false)), ok)
  assert.deepEqual(await gruposMarcados(), [])
  assert.equal((await logsDe(id)).length, 4, 'duas marcações e duas desmarcações')
  // Grupo que não existe é recusado também ao desmarcar, com a mesma frase.
  assert.deepEqual(await actions.alternarGrupoAction(grupo(randomUUID(), false)), frase)
})

test('campos a mais no pedido são ignorados: autor, data, Conta e grupo saem do servidor', async () => {
  const id = await admin()
  const outro = await semearUsuario(db, contaB, { papel: 'admin_geral', rotulo: `outro-${u()}`, semLoja: true })
  const r = await actions.mudarEstadoAction({
    chave: CHAVE, estado: 'todos', desde: '2000-01-01T00:00:00Z', alteradoPor: outro, alterado_por: outro,
    grupoId: contaB.grupoId, contaId: contaB.contaId, tipo: 'login',
  })
  assert.deepEqual(r, ok)
  const linha = await linhaDe()
  assert.equal(linha.estado, 'todos')
  assert.equal(linha.alterado_por, id)
  assert.ok(new Date(String(linha.desde)).getFullYear() >= 2026, 'desde veio do servidor, não do pedido')
  assert.deepEqual(await gruposMarcados(), [])
  const logs = await logsDe(id)
  assert.deepEqual(logs.map(l => [l.tipo, l.grupo_id, l.conta_id]), [['liberacao_alterada', null, null]])
})

test('depois de gravar, a função de decisão responde o estado novo no mesmo servidor, com a memória já cheia', async () => {
  await admin()
  // Enche a memória com o estado de antes (sem linha = desligada); a mesma hora, dentro dos 30 s.
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
  assert.deepEqual(await actions.mudarEstadoAction(estado('todos')), ok)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), true)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaB.grupoId, T0), true)
  assert.deepEqual(await actions.mudarEstadoAction(estado('desligada')), ok)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
})

test('marcar o primeiro grupo liga só para ele; o grupo de outra Conta segue sem ver; desmarcar o último não muda o estado', async () => {
  const id = await admin()
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(contaA.grupoId, true)), ok)
  assert.equal((await linhaDe()).estado, 'escolhidos')
  assert.equal((await linhaDe()).alterado_por, id)
  assert.deepEqual(await gruposMarcados(), [contaA.grupoId])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), true)
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaB.grupoId, T0), false)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(contaA.grupoId, false)), ok)
  assert.equal((await linhaDe()).estado, 'escolhidos')
  assert.deepEqual(await gruposMarcados(), [])
  assert.equal(await casca.liberadaParaGrupo(CHAVE, contaA.grupoId, T0), false)
})

test('marcar outro grupo não muda o desde; mudar de estado muda', async () => {
  await admin()
  await actions.alternarGrupoAction(grupo(contaA.grupoId, true))
  await db.execute(sql`update liberacoes_gradual set desde = '2020-06-15T12:00:00Z' where chave = ${CHAVE}`)
  await actions.alternarGrupoAction(grupo(contaB.grupoId, true))
  assert.equal(new Date(String((await linhaDe()).desde)).getFullYear(), 2020)
  await actions.mudarEstadoAction(estado('todos'))
  assert.ok(new Date(String((await linhaDe()).desde)).getFullYear() >= 2026)
})

test('ligar para todos e desligar apagam os grupos marcados', async () => {
  await admin()
  await actions.alternarGrupoAction(grupo(contaA.grupoId, true))
  await actions.alternarGrupoAction(grupo(contaB.grupoId, true))
  assert.deepEqual(await actions.mudarEstadoAction(estado('todos')), ok)
  assert.deepEqual(await gruposMarcados(), [])
  assert.equal((await linhaDe()).estado, 'todos')
  await actions.mudarEstadoAction(estado('desligada'))
  await actions.alternarGrupoAction(grupo(contaA.grupoId, true))
  assert.deepEqual(await actions.mudarEstadoAction(estado('desligada')), ok)
  assert.deepEqual(await gruposMarcados(), [])
  assert.equal((await linhaDe()).estado, 'desligada')
})

test('com a função ligada para todos, marcar ou desmarcar grupo é recusado e nada muda', async () => {
  const id = await admin()
  await actions.mudarEstadoAction(estado('todos'))
  const antes = (await logsDe(id)).length
  const frase = { ok: false, erro: 'Todos os grupos já veem esta função. Para escolher grupo a grupo, desligue primeiro.' }
  assert.deepEqual(await actions.alternarGrupoAction(grupo(contaA.grupoId, true)), frase)
  assert.deepEqual(await actions.alternarGrupoAction(grupo(contaA.grupoId, false)), frase)
  assert.equal((await linhaDe()).estado, 'todos')
  assert.deepEqual(await gruposMarcados(), [])
  assert.equal((await logsDe(id)).length, antes)
})

test('cada mudança gera uma linha no log, sem Conta nem grupo na linha; repetir o pedido não registra de novo', async () => {
  const id = await admin()
  await actions.alternarGrupoAction(grupo(contaA.grupoId, true))
  await actions.alternarGrupoAction(grupo(contaA.grupoId, true))
  await actions.mudarEstadoAction(estado('todos'))
  await actions.mudarEstadoAction(estado('todos'))
  await actions.mudarEstadoAction(estado('desligada'))
  await actions.mudarEstadoAction(estado('desligada'))
  const logs = await logsDe(id)
  assert.equal(logs.length, 3)
  assert.ok(logs.every(l => l.tipo === 'liberacao_alterada' && l.grupo_id === null && l.conta_id === null))
  const [grupoLog, ligou, desligou] = logs.map(l => l.detalhe as Record<string, unknown>)
  assert.deepEqual(grupoLog, { acao: 'grupo', chave: CHAVE, nome: 'Liberação de teste', grupoId: contaA.grupoId, grupoNome: `${PREFIXO} A`, para: true })
  assert.deepEqual(ligou, { acao: 'estado', chave: CHAVE, nome: 'Liberação de teste', de: 'escolhidos', para: 'todos', gruposApagados: 1 })
  assert.deepEqual(desligou, { acao: 'estado', chave: CHAVE, nome: 'Liberação de teste', de: 'todos', para: 'desligada', gruposApagados: 0 })
})

test('dois pedidos iguais ao mesmo tempo (clique duplo): um grupo marcado e uma linha de log', async () => {
  const id = await admin()
  const [a, b] = await Promise.all([
    actions.alternarGrupoAction(grupo(contaA.grupoId, true)),
    actions.alternarGrupoAction(grupo(contaA.grupoId, true)),
  ])
  assert.deepEqual([a, b], [ok, ok])
  assert.deepEqual(await gruposMarcados(), [contaA.grupoId])
  assert.equal((await logsDe(id)).length, 1)
})

// Estado e grupo da mesma função pedidos juntos: o resultado é o de uma das duas ordens, nunca uma mistura.
// Sem espera real: as duas actions saem no mesmo tick, várias vezes, e o que se confere é o estado final.
const RODADAS = 25

async function estadoFinal() {
  return { estado: (await linhaDe())?.estado ?? 'sem linha', grupos: await gruposMarcados() }
}

test('"Ligar para todos" junto com marcar um grupo: termina em "todos" sem grupo marcado, em qualquer ordem', async () => {
  const id = await admin()
  for (let i = 0; i < RODADAS; i++) {
    await limpar()
    await Promise.all([actions.mudarEstadoAction(estado('todos')), actions.alternarGrupoAction(grupo(contaA.grupoId, true))])
    assert.deepEqual(await estadoFinal(), { estado: 'todos', grupos: [] }, `rodada ${i}`)
  }
  assert.ok((await logsDe(id)).length >= RODADAS, 'cada rodada registrou ao menos o "todos"')
})

test('"Desligar" junto com marcar um grupo: ou desligada sem grupo, ou só o grupo pedido marcado', async () => {
  await admin()
  const possiveis = [
    { estado: 'desligada', grupos: [] },
    { estado: 'escolhidos', grupos: [contaB.grupoId] },
  ]
  for (let i = 0; i < RODADAS; i++) {
    await limpar()
    await actions.alternarGrupoAction(grupo(contaA.grupoId, true))
    await Promise.all([actions.mudarEstadoAction(estado('desligada')), actions.alternarGrupoAction(grupo(contaB.grupoId, true))])
    const final = await estadoFinal()
    assert.ok(possiveis.some(p => p.estado === final.estado && p.grupos.join() === final.grupos.join()), `rodada ${i}: ${JSON.stringify(final)}`)
  }
})

// ---- #365: excluir função que já saiu do código ----
const sobra = (final: string) => `${SOBRA}${final}`
const existe = async (chave: string) => (await execRows(sql`select 1 from liberacoes_gradual where chave = ${chave}`)).length === 1
const gruposDe = async (chave: string) => (await execRows(sql`select grupo_id from liberacoes_gradual_grupos where chave = ${chave}`)).length
const semearSobra = async (chave: string, estado: string, grupoIds: string[] = []) => {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${chave}, ${estado})`)
  for (const g of grupoIds) await db.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${chave}, ${g})`)
}

test('admin_geral exclui a sobra: apaga a linha e os grupos dela e registra uma linha no log, na mesma transação', async () => {
  const id = await admin()
  await semearSobra(sobra('a'), 'escolhidos', [contaA.grupoId, contaB.grupoId])
  assert.deepEqual(await actions.excluirSobraAction({ chave: sobra('a') }), ok)
  assert.equal(await existe(sobra('a')), false)
  assert.equal(await gruposDe(sobra('a')), 0)
  const logs = await logsDe(id)
  assert.equal(logs.length, 1)
  assert.equal(logs[0].tipo, 'liberacao_alterada')
  assert.deepEqual(logs[0].detalhe, { acao: 'excluir', chave: sobra('a'), de: 'escolhidos', gruposApagados: 2 })
})

test('pedido forjado com a chave que ainda está na lista do código: recusa, a linha e os grupos ficam, sem log', async () => {
  const id = await admin()
  await semearSobra(CHAVE, 'escolhidos', [contaA.grupoId])
  const r = await actions.excluirSobraAction({ chave: CHAVE })
  assert.deepEqual(r, { ok: false, erro: 'Esta função ainda está no código. Ela só pode ser excluída depois de sair dele.' })
  assert.equal(await existe(CHAVE), true)
  assert.equal(await gruposDe(CHAVE), 1)
  assert.equal((await logsDe(id)).length, 0)
})

test('identificador fora do formato (vazio, enorme, NUL, controle, maiúscula) recebe "Função não encontrada": nada some e nada é registrado', async () => {
  const id = await admin()
  await semearSobra(sobra('b'), 'todos')
  for (const chave of ['', 'a'.repeat(10_000), 'sobra\u0000x', 'sobra\nx', 'SOBRA_ACAO_B', sobra('b') + ' ']) {
    assert.deepEqual(await actions.excluirSobraAction({ chave }), { ok: false, erro: 'Função não encontrada' }, JSON.stringify(chave).slice(0, 30))
  }
  for (const entrada of [null, 'texto']) {
    assert.deepEqual(await actions.excluirSobraAction(entrada), { ok: false, erro: 'Pedido inválido' }, String(entrada))
  }
  assert.equal(await existe(sobra('b')), true)
  assert.equal((await logsDe(id)).length, 0)
})

test('campos a mais no pedido são ignorados: só a chave decide o que se apaga', async () => {
  await admin()
  await semearSobra(sobra('c'), 'todos')
  await semearSobra(sobra('d'), 'todos')
  assert.deepEqual(await actions.excluirSobraAction({ chave: sobra('c'), chaves: [sobra('d')], todas: true }), ok)
  assert.equal(await existe(sobra('c')), false)
  assert.equal(await existe(sobra('d')), true)
})

test('papel que não é admin_geral recebe "Sem permissão", e a sobra fica, sem log', async () => {
  await semearSobra(sobra('e'), 'todos')
  for (const papel of PAPEIS_SEM_PERMISSAO) {
    const id = await semearUsuario(db, contaA, { papel, rotulo: `exc-${papel}-${u()}` })
    logadoComo = id
    assert.deepEqual(await actions.excluirSobraAction({ chave: sobra('e') }), { ok: false, erro: 'Sem permissão' }, papel)
    assert.equal((await logsDe(id)).length, 0, papel)
  }
  logadoComo = null
  await assert.rejects(actions.excluirSobraAction({ chave: sobra('e') }), /NEXT_REDIRECT/)
  assert.equal(await existe(sobra('e')), true)
})

test('excluir o que já não existe responde ok e não grava log; excluir duas vezes grava um log só', async () => {
  const id = await admin()
  assert.deepEqual(await actions.excluirSobraAction({ chave: sobra('nunca_existiu') }), ok)
  assert.equal((await logsDe(id)).length, 0)
  await semearSobra(sobra('f'), 'todos')
  assert.deepEqual(await actions.excluirSobraAction({ chave: sobra('f') }), ok)
  assert.deepEqual(await actions.excluirSobraAction({ chave: sobra('f') }), ok)
  assert.equal((await logsDe(id)).length, 1)
})

test('depois de excluir: a sobra some da tela, a função da lista segue liberada e a memória é zerada', async () => {
  await admin()
  await semearSobra(CHAVE, 'todos')
  for (const final of ['g', 'h', 'j']) await semearSobra(sobra(final), 'todos')
  const vendo = (grupoId: string) => casca.liberadaParaGrupo(CHAVE, grupoId, T0)
  assert.equal(await vendo(contaA.grupoId), true)
  await actions.excluirSobraAction({ chave: sobra('g') })
  assert.deepEqual([await vendo(contaA.grupoId), await vendo(contaB.grupoId)], [true, true], 'a função da lista segue igual')
  // Muda a função da lista por fora, com a memória cheia: só uma memória zerada deixa a próxima leitura ver isso.
  await db.execute(sql`update liberacoes_gradual set estado = 'desligada' where chave = ${CHAVE}`)
  assert.equal(await vendo(contaA.grupoId), true, 'antes da exclusão, a memória ainda serve o estado velho')
  await actions.excluirSobraAction({ chave: sobra('h') })
  assert.equal(await vendo(contaA.grupoId), false, 'no mesmo instante: a exclusão zerou a memória')
  const { lerTelaDaLiberacao } = await import('@/lib/liberacao-gradual-leitura')
  const chaves = (await lerTelaDaLiberacao()).sobras.map(s => s.chave)
  assert.deepEqual([sobra('g'), sobra('h'), sobra('j')].map(c => chaves.includes(c)), [false, false, true])
})

test('a gravação também recusa a chave da lista, para o caso de alguém chamá-la sem passar pela leitura do pedido', async () => {
  const id = await admin()
  await semearSobra(CHAVE, 'todos')
  const { excluirSobraDaLiberacao } = await import('@/lib/liberacao-gradual-gravacao')
  assert.deepEqual(await excluirSobraDaLiberacao(id, { chave: CHAVE }), { ok: false, erro: 'Esta função ainda está no código. Ela só pode ser excluída depois de sair dele.' })
  assert.equal(await existe(CHAVE), true)
  assert.equal((await logsDe(id)).length, 0)
})

test('duas exclusões da mesma sobra ao mesmo tempo (clique duplo): as duas respondem ok, uma linha de log, linha e grupos apagados', async () => {
  const id = await admin()
  await semearSobra(sobra('i'), 'escolhidos', [contaA.grupoId, contaB.grupoId])
  const respostas = await Promise.all([1, 2, 3].map(() => actions.excluirSobraAction({ chave: sobra('i') })))
  assert.deepEqual(respostas, [ok, ok, ok])
  assert.equal(await existe(sobra('i')), false)
  assert.equal(await gruposDe(sobra('i')), 0)
  const logs = await logsDe(id)
  assert.equal(logs.length, 1)
  assert.deepEqual(logs[0].detalhe, { acao: 'excluir', chave: sobra('i'), de: 'escolhidos', gruposApagados: 2 })
})
