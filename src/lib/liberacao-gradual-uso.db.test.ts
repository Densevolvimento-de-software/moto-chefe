// Teste de banco dos guards da Liberação gradual (#363): página e ação decidem pela mesma função do #361, grupo a
// grupo, com o grupo ativo da sessão como a tela o manda. Fronteira mockada: o cookie do grupo ativo (next/headers).
// O menu não entra aqui: nenhum item real usa liberação ainda (o ramo dele tem teste de unidade em navegacao.test.ts).
import { after, before, beforeEach, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { apagarContasSemeadas, semearContaBase, type Base } from '@/test/semear-conta'
import { CHAVE_DOS_TESTES, desligarLiberacao, ligarLiberacao } from '@/test/semear-liberacao'
import { sessaoDe } from '@/test/sessao'
import { travarChaveDeTeste } from '@/test/trava-liberacao-de-teste'
import { MENSAGEM_LIBERACAO_DESLIGADA } from './liberacao-gradual-regra'
import type { EstadoLiberacao } from './liberacao-gradual-lista'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

let cookieGrupo: string | undefined
const mocks = [
  mock.module('next/headers', { namedExports: {
    cookies: async () => ({ get: (nome: string) => (nome === 'grupoAtivo' && cookieGrupo ? { value: cookieGrupo } : undefined) }),
  } }),
]

type Db = typeof import('@/lib/db')
type Uso = typeof import('./liberacao-gradual-uso')
let db: Db['db']
let uso: Uso
let soltarTrava: () => Promise<void>

const CHAVE = CHAVE_DOS_TESTES
const PREFIXO = 'LIBGRAD363'
let contaA: Base
let contaB: Base

const quem = (b: Base, papel: string) => ({ ...sessaoDe(b, papel, randomUUID()), email: `${papel}@teste.invalid` })
type Quem = ReturnType<typeof quem>

before(async () => {
  ;({ db } = await import('@/lib/db'))
  // A chave é compartilhada com os outros arquivos da liberação: esperar a vez, não apagar a linha deles.
  soltarTrava = await travarChaveDeTeste()
  uso = await import('./liberacao-gradual-uso')
  contaA = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '00000000000361' }))
  contaB = await db.transaction(tx => semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '00000000000362' }))
})

const gravar = (estado: EstadoLiberacao, escolhidos: string[] = []) => ligarLiberacao(db, CHAVE, estado, escolhidos)

beforeEach(async () => {
  await desligarLiberacao(db, CHAVE)
  cookieGrupo = undefined
})

after(async () => {
  await desligarLiberacao(db, CHAVE)
  await db.transaction(tx => apagarContasSemeadas(tx, { contaIds: [contaA.contaId, contaB.contaId], prefixo: PREFIXO }))
  mocks.forEach(m => m.restore())
  await soltarTrava()
})

const naPagina = (u: Quem) => uso.exigirLiberacaoPagina(u, CHAVE).then(() => true, e => {
  assert.match(String(e?.digest), /404/, 'a página só pode falhar com "não encontrado"')
  return false
})
const naAcao = (u: Quem) => uso.exigirLiberacaoAcao(u, CHAVE).then(() => true, e => {
  assert.equal(e?.message, MENSAGEM_LIBERACAO_DESLIGADA, 'a ação só pode falhar com a frase única')
  return false
})
const nosDois = async (u: Quem) => [await naPagina(u), await naAcao(u)]

test('desligada (sem linha): página não encontrada e ação recusada com a frase, para admin_geral e aux_adm', async () => {
  for (const papel of ['admin_geral', 'aux_adm']) assert.deepEqual(await nosDois(quem(contaA, papel)), [false, false], papel)
})

test('ligada para o grupo A: página e ação passam para admin_geral, admin_socio e aux_adm do A', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  cookieGrupo = contaA.grupoId
  for (const papel of ['admin_geral', 'admin_socio', 'aux_adm']) assert.deepEqual(await nosDois(quem(contaA, papel)), [true, true], papel)
})

test('grupo A ligado e B não: a Conta B não abre nem executa; trocar o grupo ativo troca a resposta', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  assert.deepEqual(await nosDois(quem(contaB, 'aux_adm')), [false, false])

  const geral = quem(contaA, 'admin_geral')
  cookieGrupo = contaA.grupoId
  assert.equal(await uso.liberadaNaSessao(geral, CHAVE), true)
  cookieGrupo = contaB.grupoId
  assert.equal(await uso.liberadaNaSessao(geral, CHAVE), false)
})

test('página e ação concordam em todos os estados da liberação', async () => {
  const estados: [EstadoLiberacao, string[], boolean, boolean][] = [
    ['desligada', [], false, false],
    ['escolhidos', [], false, false],
    ['escolhidos', [contaA.grupoId], true, false],
    ['todos', [], true, true],
  ]
  for (const [estado, escolhidos, esperaA, esperaB] of estados) {
    await gravar(estado, escolhidos)
    for (const [conta, espera] of [[contaA, esperaA], [contaB, esperaB]] as const) {
      assert.deepEqual(await nosDois(quem(conta, 'aux_adm')), [espera, espera], `${estado} ${escolhidos.length} ${conta.nome}`)
    }
  }
})

test('sessão aberta quando a liberação desliga: a próxima ação recebe a frase', async () => {
  await gravar('escolhidos', [contaA.grupoId])
  const u = quem(contaA, 'aux_adm')
  assert.equal(await naAcao(u), true)
  await gravar('desligada')
  assert.equal(await naAcao(u), false)
})

test('usuário sem loja: página não encontrada e ação com a frase', async () => {
  await gravar('todos')
  assert.deepEqual(await nosDois({ ...quem(contaA, 'aux_adm'), lojaId: null, contaId: null }), [false, false])
})

test('admin_socio sem loja e sem grupos de acesso: página não encontrada e ação com a frase', async () => {
  await gravar('todos')
  assert.deepEqual(await nosDois({ ...quem(contaA, 'admin_socio'), lojaId: null, contaId: null }), [false, false])
})

test('outra falha ao achar o grupo (loja que não existe) não vira "desligada": estoura', async () => {
  await gravar('todos')
  const lojaFantasma = { ...quem(contaA, 'aux_adm'), lojaId: randomUUID() }
  await assert.rejects(uso.liberadaNaSessao(lojaFantasma, CHAVE), /Loja do usuário não encontrada/)
  await assert.rejects(uso.exigirLiberacaoPagina(lojaFantasma, CHAVE), /Loja do usuário não encontrada/)
  await assert.rejects(uso.exigirLiberacaoAcao(lojaFantasma, CHAVE), /Loja do usuário não encontrada/)
})
