// Teste de banco: Postgres descartável, como grupo-emissor.db.test.ts.
// O grupo que o usuário vê é lido com a Conta dentro da consulta (#628, PR21a): o que a consulta traz, e não só o que a função devolve.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { cnpjDeTeste, semearContaVazia, semearGrupo } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
type Visivel = typeof import('@/lib/notagateway/grupo-visivel')['grupoQueOUsuarioVe']
type Usuario = Parameters<Visivel>[0]
let db: Db['db']
let grupoQueOUsuarioVe: Visivel
let usuarioDaRede: typeof import('@/lib/grupos-liberados')['usuarioDaRede']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ grupoQueOUsuarioVe } = await import('@/lib/notagateway/grupo-visivel'))
  ;({ usuarioDaRede } = await import('@/lib/grupos-liberados'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

const SEMENTE = { prefixo: 'GV628' }

/** O executor cujas consultas anotam as linhas que devolveram ao servidor: prova o que a consulta traz, e não só o que a função devolve. Não vê leitura feita pelo `db` global. */
function comLeituraRegistrada(tx: Tx) {
  const lidas: unknown[][] = []
  const envolver = (alvo: object): object => new Proxy(alvo, {
    get(obj, prop) {
      if (prop === 'then') {
        return (ok: (v: unknown) => unknown, erro: (e: unknown) => unknown) =>
          (obj as unknown as Promise<unknown[]>).then(linhas => { lidas.push(linhas); return linhas }).then(ok, erro)
      }
      const v = Reflect.get(obj, prop)
      return typeof v === 'function' ? (...args: unknown[]) => {
        const r = v.apply(obj, args)
        return r && typeof r === 'object' ? envolver(r) : r
      } : v
    },
  })
  const exec = { select: (...a: unknown[]) => envolver((tx.select as (...x: unknown[]) => object)(...a)) }
  return { exec: exec as unknown as Tx, lidas }
}

/** Contas A, B e da Rede, cada uma com um grupo e a loja dele; a A tem um 2º grupo. */
async function cenario(tx: Tx) {
  const grupoDe = async (nome: string, contaId?: string) => {
    const conta = contaId ?? await semearContaVazia(tx, { ...SEMENTE, nome })
    const g = await semearGrupo(tx, conta, { ...SEMENTE, nome, cnpj: cnpjDeTeste() })
    return { id: g.grupoId, lojaId: g.lojaId, contaId: conta }
  }
  const a = await grupoDe('A')
  return { a, a2: await grupoDe('A2', a.contaId), b: await grupoDe('B'), rede: await grupoDe('Rede') }
}
type Cenario = Awaited<ReturnType<typeof cenario>>
type Grupo = Cenario['a']

const socio = (g: Grupo, gruposAcesso: string[] = []): Usuario => ({ papel: 'admin_socio', lojaId: g.lojaId, contaId: g.contaId, gruposAcesso })
const adminGeral: Usuario = { papel: 'admin_geral', lojaId: null, contaId: null, gruposAcesso: [] }

/** O admin_rede (da Conta da Rede) operando o grupo A que o admin_geral liberou para ele, como a sessão o monta (`usuarioDaRede`). */
const personaNoGrupoA = (c: Cenario): Usuario =>
  usuarioDaRede({ papel: 'admin_rede', lojaId: c.rede.lojaId, contaId: c.rede.contaId, gruposAcesso: [], gruposAprovacao: [] }, [{ grupoId: c.a.id, contaId: c.a.contaId }], c.a.id)

/** O que a função devolve quando aceita o grupo. */
const aceito = (g: Grupo) => ({ id: g.id, contaId: g.contaId })

/** As linhas lidas que são do grupo dado ou da Conta dele (as consultas de `grupos` devolvem `id` e `contaId`). */
const lidasDe = (lidas: unknown[][], g: Grupo) => (lidas.flat() as { id?: string; contaId?: string }[]).filter(l => l.id === g.id || l.contaId === g.contaId)

test('sócio da Conta B pede o grupo da Conta A, que está no gruposAcesso dele: null, e nenhuma linha da Conta A chega ao servidor', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    const { exec, lidas } = comLeituraRegistrada(tx)
    assert.equal(await grupoQueOUsuarioVe(socio(c.b, [c.a.id]), c.a.id, exec), null)
    assert.deepEqual(lidasDe(lidas, c.a), [])
  })
})

test('usuário sem Conta e sem grupo liberado, com o grupo da A no gruposAcesso: null, e nenhuma linha da Conta A chega ao servidor', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    const { exec, lidas } = comLeituraRegistrada(tx)
    const semConta: Usuario = { papel: 'admin_socio', lojaId: null, contaId: null, gruposAcesso: [c.a.id] }
    assert.equal(await grupoQueOUsuarioVe(semConta, c.a.id, exec), null)
    assert.deepEqual(lidasDe(lidas, c.a), [])
  })
})

test('admin_rede na persona do grupo liberado pede outro grupo da Conta dona, que não foi liberado a ele: null, e nenhuma linha dele chega ao servidor', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    const { exec, lidas } = comLeituraRegistrada(tx)
    assert.equal(await grupoQueOUsuarioVe(personaNoGrupoA(c), c.a2.id, exec), null)
    assert.deepEqual(lidasDe(lidas, c.a2), [])
  })
})

test('admin_geral recebe o grupo de qualquer Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    assert.deepEqual(await grupoQueOUsuarioVe(adminGeral, c.a.id, tx), aceito(c.a))
    assert.deepEqual(await grupoQueOUsuarioVe(adminGeral, c.b.id, tx), aceito(c.b))
  })
})

test('sócio recebe o grupo da própria loja e o da própria Conta que está no gruposAcesso dele, e não outro grupo da Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    assert.deepEqual(await grupoQueOUsuarioVe(socio(c.a), c.a.id, tx), aceito(c.a))
    assert.equal(await grupoQueOUsuarioVe(socio(c.a), c.a2.id, tx), null)
    assert.deepEqual(await grupoQueOUsuarioVe(socio(c.a, [c.a2.id]), c.a2.id, tx), aceito(c.a2))
  })
})

test('admin_rede na persona do grupo liberado recebe o liberado e um grupo da própria Conta dele, e não o de outra Conta', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    const persona = personaNoGrupoA(c)
    assert.deepEqual(await grupoQueOUsuarioVe(persona, c.a.id, tx), aceito(c.a))
    assert.deepEqual(await grupoQueOUsuarioVe(persona, c.rede.id, tx), aceito(c.rede))
    assert.equal(await grupoQueOUsuarioVe(persona, c.b.id, tx), null)
  })
})

test('usuário sem Conta recebe o grupo liberado a ele', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await cenario(tx)
    const semConta: Usuario = { papel: 'admin_socio', lojaId: null, contaId: null, gruposAcesso: [], gruposLiberados: [{ grupoId: c.a.id }] }
    assert.deepEqual(await grupoQueOUsuarioVe(semConta, c.a.id, tx), aceito(c.a))
  })
})
