// Teste de banco: os CNPJs do grupo como as telas da conciliação e das maquininhas os mostram (#633). Postgres
// descartável, como src/lib/maquininhas-admin.db.test.ts: cada teste roda numa transação desfeita.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { nomeDeTeste, semearContaBase, semearDoisCnpjs, semearGrupo, semearLoja, cnpjDeTeste } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let mod: typeof import('@/lib/cnpj-na-tela')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  mod = await import('@/lib/cnpj-na-tela')
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

const PREFIXO = 'CNPJTELA'
const comMascara = /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/
const soDigitos = (v: string) => v.replace(/\D/g, '')

test('grupo de 2 CNPJs: cada CNPJ vem com a máscara, as lojas ativas dele por nome e o rótulo "CNPJ (lojas)", na ordem do número', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: 'Rotulo' })
    await semearLoja(tx, d.grupoId, 'Loja A2', d.cnpjAId)
    const lojaA = nomeDeTeste(PREFIXO, 'Rotulo', 'Loja')
    const lojaB = nomeDeTeste(PREFIXO, 'Rotulo', 'Loja B')

    const lista = await mod.cnpjsDaTelaDoGrupo({ id: d.grupoId, contaId: d.contaId }, tx)

    assert.ok(lista)
    const esperados = [
      { id: d.cnpjAId, digitos: d.cnpjA, lojas: `Loja A2, ${lojaA}` },
      { id: d.cnpjBId, digitos: d.cnpjB, lojas: lojaB },
    ].sort((x, y) => x.digitos.localeCompare(y.digitos))
    assert.deepEqual(lista.map(c => [c.id, soDigitos(c.cnpj), c.lojas]), esperados.map(e => [e.id, e.digitos, e.lojas]))
    for (const c of lista) {
      assert.match(c.cnpj, comMascara)
      assert.equal(c.rotulo, `${c.cnpj} (${c.lojas})`)
    }
  })
})

test('loja inativa não entra no rótulo; CNPJ sem loja ativa vem só com o número, sem parênteses', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: 'Inativa' })
    await tx.execute(sql`update lojas set ativa = false where id = ${d.lojaBId}`)

    const lista = await mod.cnpjsDaTelaDoGrupo({ id: d.grupoId, contaId: d.contaId }, tx)

    const doB = lista?.find(c => c.id === d.cnpjBId)
    assert.deepEqual([doB?.lojas, doB?.rotulo], ['', doB?.cnpj])
    assert.match(doB?.cnpj ?? '', comMascara)
  })
})

test('grupo de 1 CNPJ: nada (nenhuma tela mostra CNPJ)', async () => {
  await emTransacaoDesfeita(async tx => {
    const g = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Unico', cnpj: cnpjDeTeste() })
    assert.equal(await mod.cnpjsDaTelaDoGrupo({ id: g.grupoId, contaId: g.contaId }, tx), null)
  })
})

test('só o CNPJ e as lojas do grupo: outro grupo da Conta não entra, e a Conta errada no pedido não acha nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const d = await semearDoisCnpjs(tx, { prefixo: PREFIXO, nome: 'Isola' })
    await semearGrupo(tx, d.contaId, { prefixo: PREFIXO, nome: 'Irmao', cnpj: cnpjDeTeste() })
    const outraConta = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'Outra', cnpj: cnpjDeTeste() })

    const lista = await mod.cnpjsDaTelaDoGrupo({ id: d.grupoId, contaId: d.contaId }, tx)

    assert.equal(lista?.length, 2)
    assert.ok(lista?.every(c => !c.lojas.includes(nomeDeTeste(PREFIXO, 'Irmao', 'Loja'))))
    assert.equal(await mod.cnpjsDaTelaDoGrupo({ id: d.grupoId, contaId: outraConta.contaId }, tx), null)
  })
})
