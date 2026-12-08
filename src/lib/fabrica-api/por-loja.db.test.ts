// Teste de banco: Postgres descartável. Leitura da API da fábrica de várias lojas: loja sem chave, chave recusada
// sem parar as outras, chave ilegível e loja inativa. Fronteira mockada: só o cliente HTTP (passado por parâmetro).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearLoja } from '@/test/semear-conta'
import { pedidoDetalhe36798, pedidoResumo36798 } from './exemplos-api.test-data'
import { ErroFabricaApi, type ClienteFabricaApi } from './cliente'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url
process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

type Db = typeof import('@/lib/db')
let db: Db['db']
let sincronizarLojasFabricaApi: typeof import('./por-loja')['sincronizarLojasFabricaApi']
let cifrarChave: typeof import('./chave')['cifrarChave']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ sincronizarLojasFabricaApi } = await import('./por-loja'))
  ;({ cifrarChave } = await import('./chave'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

// Chaves só de teste: o cliente falso decide pelo texto.
const CHAVE_BOA = 'chave-falsa-boa-0123456789'
const CHAVE_RECUSADA = 'chave-falsa-recusada-0123456789'
const CHAVE_QUE_EXPLODE = 'chave-falsa-explode-0123456789'

function criarClienteFalso(chave: string): ClienteFabricaApi {
  // Falha que não é ErroFabricaApi, com a chave dentro da mensagem: o resultado não pode repeti-la.
  if (chave === CHAVE_QUE_EXPLODE) throw new Error(`falha inesperada com ${chave}`)
  if (chave === CHAVE_RECUSADA) {
    return {
      listarPedidos: async () => { throw new ErroFabricaApi(401, 'Chave recusada pela fábrica (401)') },
      detalhePedido: async () => { throw new Error('não deveria chegar') },
      listarGarantias: async () => [],
      detalheGarantia: async () => { throw new Error('não deveria chegar') },
    }
  }
  return {
    listarPedidos: async () => [pedidoResumo36798],
    detalhePedido: async () => pedidoDetalhe36798,
    listarGarantias: async () => [],
    detalheGarantia: async () => { throw new Error('não deveria chegar') },
  }
}

const definirChave = (lojaId: string, pacote: string | null) =>
  db.execute(sql`update lojas set fabrica_api_chave = ${pacote} where id = ${lojaId}`)

test('sem chave, chave recusada e chave boa: cada loja com o seu resultado, sem parar as outras', async () => {
  const conta = await semearContaBase(db, { prefixo: 'FAPI5', nome: 'A', cnpj: '33333333000191' })
  try {
    const semChave = conta.lojaId
    const recusada = await semearLoja(db, conta.grupoId, 'A1 recusada FAPI5')
    const boa = await semearLoja(db, conta.grupoId, 'A2 boa FAPI5')
    const ilegivel = await semearLoja(db, conta.grupoId, 'A3 ilegivel FAPI5')
    await definirChave(recusada, cifrarChave(CHAVE_RECUSADA))
    await definirChave(boa, cifrarChave(CHAVE_BOA))
    await definirChave(ilegivel, 'isto-nao-e-um-pacote')

    const r = await sincronizarLojasFabricaApi([semChave, recusada, boa, ilegivel], criarClienteFalso)
    const por = (id: string) => r.find(x => x.lojaId === id)!

    assert.equal(r.length, 4)
    assert.equal(por(semChave).status, 'sem_chave')
    assert.equal(por(recusada).status, 'erro')
    assert.equal(por(recusada).erro, 'Chave recusada pela fábrica (401)')
    assert.equal(por(boa).status, 'ok', 'a loja depois da recusada segue')
    assert.equal(por(boa).documentos, 1)
    assert.equal(por(ilegivel).status, 'erro')
    assert.equal(por(ilegivel).erro, 'Chave da API ilegível; cadastre de novo')
    assert.ok(!JSON.stringify(r).includes('isto-nao-e-um-pacote'), 'o pacote não vaza no resultado')

    const [{ n }] = ((await db.execute(sql`select count(*)::int as n from fabrica_documentos where loja_id = ${boa}`)) as unknown as { rows: { n: number }[] }).rows
    assert.equal(n, 1)
    const [{ m }] = ((await db.execute(sql`select count(*)::int as m from fabrica_documentos where loja_id = ${recusada}`)) as unknown as { rows: { m: number }[] }).rows
    assert.equal(m, 0)
  } finally {
    await db.execute(sql`delete from fabrica_documento_itens where documento_id in (select id from fabrica_documentos where grupo_id = ${conta.grupoId})`)
    await db.execute(sql`delete from fabrica_documentos where grupo_id = ${conta.grupoId}`)
    await db.execute(sql`delete from fabrica_api_sync_loja where grupo_id = ${conta.grupoId}`)
    await apagarContasSemeadas(db, { contaIds: [conta.contaId], prefixo: 'FAPI5' })
  }
})

test('loja inativa não é lida, mesmo com chave', async () => {
  const conta = await semearContaBase(db, { prefixo: 'FAPI5', nome: 'B', cnpj: '44444444000191' })
  try {
    await definirChave(conta.lojaId, cifrarChave(CHAVE_BOA))
    await db.execute(sql`update lojas set ativa = false where id = ${conta.lojaId}`)
    assert.deepEqual(await sincronizarLojasFabricaApi([conta.lojaId], criarClienteFalso), [])
  } finally {
    await apagarContasSemeadas(db, { contaIds: [conta.contaId], prefixo: 'FAPI5' })
  }
})

test('loja que lança não para as outras e o erro é texto fixo, sem a chave', async () => {
  const conta = await semearContaBase(db, { prefixo: 'FAPI5', nome: 'C', cnpj: '77777777000191' })
  try {
    const explode = await semearLoja(db, conta.grupoId, 'C1 explode FAPI5')
    const seguinte = await semearLoja(db, conta.grupoId, 'C2 segue FAPI5')
    await definirChave(explode, cifrarChave(CHAVE_QUE_EXPLODE))
    await definirChave(seguinte, cifrarChave(CHAVE_BOA))
    await definirChave(conta.lojaId, null)

    const r = await sincronizarLojasFabricaApi([explode, seguinte], criarClienteFalso)
    assert.equal(r.length, 2)
    assert.equal(r[0].lojaId, explode)
    assert.equal(r[0].status, 'erro')
    assert.equal(r[0].erro, 'Erro ao ler a fábrica nesta loja')
    assert.ok(!JSON.stringify(r).includes(CHAVE_QUE_EXPLODE))
    assert.equal(r[1].lojaId, seguinte)
    assert.equal(r[1].status, 'ok')
  } finally {
    await db.execute(sql`delete from fabrica_documento_itens where documento_id in (select id from fabrica_documentos where grupo_id = ${conta.grupoId})`)
    await db.execute(sql`delete from fabrica_documentos where grupo_id = ${conta.grupoId}`)
    await db.execute(sql`delete from fabrica_api_sync_loja where grupo_id = ${conta.grupoId}`)
    await apagarContasSemeadas(db, { contaIds: [conta.contaId], prefixo: 'FAPI5' })
  }
})
