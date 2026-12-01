// Teste de banco da Liberação gradual no menu, na página e na ação (#363): as três formas decidem pela
// mesma função do #361, grupo a grupo, com sessão e cookie de grupo como a tela os manda.
// Fronteira mockada: sessão (getUsuarioLogado) e o cookie do grupo ativo (next/headers).
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, type Base } from '@/test/semear-conta'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { MENSAGEM_LIBERACAO_DESLIGADA } from './liberacao-gradual-regra'
import type { ChaveLiberacao } from './liberacao-gradual-lista'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let sessao: Record<string, unknown> = {}
let cookieGrupo: string | undefined
const mocks = [
  mock.module('@/lib/auth', { namedExports: { getUsuarioLogado: async () => sessao } }),
  mock.module('next/headers', { namedExports: {
    cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
  } }),
]

type Db = typeof import('@/lib/db')
type Uso = typeof import('./liberacao-gradual-uso')
type Servidor = typeof import('./navegacao-servidor')
type Acoes = typeof import('@/app/(dashboard)/liberacao-teste/actions')
let db: Db['db']
let execRows: Db['execRows']
let uso: Uso
let servidor: Servidor
let acoes: Acoes
let zerarMemoria: () => void
let soltarTrava: () => Promise<void>

const CHAVE: ChaveLiberacao = 'liberacao_de_teste'
const PREFIXO = 'LIBGRAD363'
const HREF = '/liberacao-teste'
let contaA: Base
let contaB: Base

const quem = (b: Base, papel: string) => ({ ...sessaoDe(b, papel, randomUUID()), email: `${papel}@teste.invalid` })

before(async () => {
  ;({ db, execRows } = await import('@/lib/db'))
  // A chave de teste é compartilhada com os outros arquivos da liberação: esperar a vez, não apagar a linha deles.
  soltarTrava = await travarChaveDeTeste()
  uso = await import('./liberacao-gradual-uso')
  servidor = await import('./navegacao-servidor')
  acoes = await import('@/app/(dashboard)/liberacao-teste/actions')
  zerarMemoria = (await import('./liberacao-gradual')).zerarMemoriaDasLiberacoes
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000361' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000362' }))
})

async function gravar(estado: string, escolhidos: string[] = []) {
  await db.execute(sql`insert into liberacoes_gradual (chave, estado) values (${CHAVE}, ${estado})
    on conflict (chave) do update set estado = excluded.estado, desde = now()`)
  await db.execute(sql`delete from liberacoes_gradual_grupos where chave = ${CHAVE}`)
  for (const grupoId of escolhidos) {
    await db.execute(sql`insert into liberacoes_gradual_grupos (chave, grupo_id) values (${CHAVE}, ${grupoId})`)
  }
  zerarMemoria()
}

beforeEach(async () => {
  await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE}`)
  zerarMemoria()
  cookieGrupo = undefined
})

after(async () => {
  await db.execute(sql`delete from liberacoes_gradual where chave = ${CHAVE}`)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds: [contaA.contaId, contaB.contaId], prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
  await soltarTrava()
})

const noMenu = async (u: ReturnType<typeof quem>) => (await servidor.itensDoUsuario(u)).some(i => i.id === 'liberacao-teste')
const naPagina = async (u: ReturnType<typeof quem>) => uso.exigirLiberacaoPagina(u, CHAVE).then(() => true, e => {
  assert.match(String(e?.digest), /404/, 'a página só pode falhar com "não encontrado"')
  return false
})
const naAcao = async (u: ReturnType<typeof quem>) => { sessao = u; return (await acoes.rodarTesteLiberacao()).ok }

test('desligada (sem linha): sem item no menu, página não encontrada e ação recusada com a frase, para admin_geral e aux_adm', async () => {
  for (const papel of ['admin_geral', 'aux_adm']) {
    const u = quem(contaA, papel)
    assert.equal(await noMenu(u), false, papel)
    assert.equal(await naPagina(u), false, papel)
    sessao = u
    assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: false, erro: MENSAGEM_LIBERACAO_DESLIGADA }, papel)
  }
})

test('ligada para o grupo A: item, página e ação para admin_geral, admin_socio e aux_adm do A; ação devolve o nome do grupo', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  const [{ nome: nomeDoGrupoA }] = await execRows(sql`select nome from grupos where id = ${contaA.grupoId}`)
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm']) {
    const u = quem(contaA, papel)
    cookieGrupo = contaA.grupoId
    assert.equal(await noMenu(u), true, papel)
    assert.equal(await naPagina(u), true, papel)
    sessao = u
    assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: true, dados: nomeDoGrupoA }, papel)
  }
})

test('papel fora da lista (vendedor) com a liberação ligada: sem item, sem permissão para a ação', async () => {
  await gravar('todos')
  const u = quem(contaA, 'vendedor')
  assert.equal(await noMenu(u), false)
  assert.equal(await servidor.podeAcessarComLiberacao(u, HREF), false)
  sessao = u
  assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: false, erro: 'Sem permissão' })
})

test('grupo A ligado e B não: a Conta B não vê, não abre e não executa; trocar o grupo ativo troca o menu', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  const deB = quem(contaB, 'aux_adm')
  assert.equal(await noMenu(deB), false)
  assert.equal(await naPagina(deB), false)
  sessao = deB
  assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: false, erro: MENSAGEM_LIBERACAO_DESLIGADA })

  const geral = quem(contaA, 'admin_geral')
  cookieGrupo = contaA.grupoId
  assert.equal(await noMenu(geral), true)
  cookieGrupo = contaB.grupoId
  assert.equal(await noMenu(geral), false)
})

test('menu, página e ação concordam em todos os estados da liberação', async () => {
  const estados: [string, string[], boolean, boolean][] = [
    ['desligada', [], false, false],
    ['escolhidos', [], false, false],
    ['escolhidos', [contaA.grupoId], true, false],
    ['todos', [], true, true],
  ]
  for (const [estado, escolhidos, esperaA, esperaB] of estados) {
    await gravar(estado, escolhidos)
    for (const [conta, espera] of [[contaA, esperaA], [contaB, esperaB]] as const) {
      const u = quem(conta, 'aux_adm')
      const rotulo = `${estado} ${escolhidos.length} ${conta.nome}`
      assert.deepEqual([await noMenu(u), await naPagina(u), await naAcao(u)], [espera, espera, espera], rotulo)
    }
  }
})

test('sessão aberta quando a liberação desliga: a próxima ação recebe a frase e a sessão segue a mesma', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  const u = quem(contaA, 'aux_adm')
  assert.equal(await naAcao(u), true)
  await db.execute(sql`update liberacoes_gradual set estado = 'desligada' where chave = ${CHAVE}`)
  zerarMemoria()
  assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: false, erro: MENSAGEM_LIBERACAO_DESLIGADA })
  assert.equal(sessao, u)
})

test('usuário sem loja: menu sem o item, página não encontrada e ação com a frase', async () => {
  await gravar('todos')
  const semLoja = { ...quem(contaA, 'aux_adm'), lojaId: null, contaId: null }
  assert.equal(await noMenu(semLoja), false)
  assert.equal(await naPagina(semLoja), false)
  sessao = semLoja
  assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: false, erro: MENSAGEM_LIBERACAO_DESLIGADA })
})

test('admin_socio sem loja e sem grupos de acesso: menu sem o item, página não encontrada e ação com a frase', async () => {
  await gravar('todos')
  const socioSemGrupo = { ...quem(contaA, 'admin_socio'), lojaId: null, contaId: null }
  assert.equal(await noMenu(socioSemGrupo), false)
  assert.equal(await naPagina(socioSemGrupo), false)
  sessao = socioSemGrupo
  assert.deepEqual(await acoes.rodarTesteLiberacao(), { ok: false, erro: MENSAGEM_LIBERACAO_DESLIGADA })
})

test('outra falha ao achar o grupo (loja que não existe) não vira "item fora do menu": o menu estoura', async () => {
  await gravar('todos')
  const lojaFantasma = { ...quem(contaA, 'aux_adm'), lojaId: randomUUID() }
  await assert.rejects(servidor.itensDoUsuario(lojaFantasma), /Loja do usuário não encontrada/)
})

// A própria página: a ordem dos guards (liberação, depois papel) só aparece chamando-a.
const abrirPagina = async (u: ReturnType<typeof quem>) => {
  sessao = u
  const { default: Pagina } = await import('@/app/(dashboard)/liberacao-teste/page')
  return Pagina().then(() => 'renderiza', e => String(e?.digest))
}

test('página desligada: não encontrado para admin_geral e para vendedor', async () => {
  for (const papel of ['admin_geral', 'vendedor']) {
    assert.match(await abrirPagina(quem(contaA, papel)), /404/, papel)
  }
})

test('página ligada: vendedor volta ao /dashboard e aux_adm renderiza', async () => {
  await gravar('todos')
  assert.match(await abrirPagina(quem(contaA, 'vendedor')), /NEXT_REDIRECT;.*\/dashboard/)
  assert.equal(await abrirPagina(quem(contaA, 'aux_adm')), 'renderiza')
})
