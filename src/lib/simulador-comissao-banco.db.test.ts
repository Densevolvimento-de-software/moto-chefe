// Teste de banco: o simulador do vendedor usa a opção do grupo da loja dele (#515). Com a opção desligada na Conta A
// e ligada na Conta B, cada vendedor lê o próprio grupo e vê só a própria opção.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { apagarContasSemeadas, semearContaBase, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

const P = 'SIM515'
const cnpj = () => String(Math.floor(Math.random() * 1e14)).padStart(14, '0')

type Db = typeof import('@/lib/db')
let db: Db['db']
let getGrupoAtivo: typeof import('@/lib/grupo')['getGrupoAtivo']
let paramsDoSimulador: typeof import('@/lib/simulador-comissao')['paramsDoSimulador']
let contas: string[] = []

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ getGrupoAtivo } = await import('@/lib/grupo'))
  ;({ paramsDoSimulador } = await import('@/lib/simulador-comissao'))
})

// Os dados são gravados de verdade (getGrupoAtivo lê pelo db global), então são apagados no fim pelo prefixo.
after(async () => {
  if (contas.length) await db.transaction(tx => apagarContasSemeadas(tx, { contaIds: contas, prefixo: P }))
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

test('vendedor de cada Conta lê a opção do próprio grupo, nunca a da outra', async () => {
  const { a, b, vendedorA, vendedorB } = await db.transaction(async tx => {
    const a = await semearContaBase(tx, { prefixo: P, nome: 'A', cnpj: cnpj() })
    const b = await semearContaBase(tx, { prefixo: P, nome: 'B', cnpj: cnpj() })
    contas = [a.contaId, b.contaId]
    await tx.execute(sql`update grupos set simulador_comissao_ligado = false where id = ${a.grupoId}`)
    const vendedorA = await semearUsuario(tx, a, { papel: 'vendedor', rotulo: 'vendA' })
    const vendedorB = await semearUsuario(tx, b, { papel: 'vendedor', rotulo: 'vendB' })
    return { a, b, vendedorA, vendedorB }
  })

  const grupoDeA = await getGrupoAtivo({ id: vendedorA, papel: 'vendedor', lojaId: a.lojaId, contaId: a.contaId, papeisExtras: [] } as never)
  const grupoDeB = await getGrupoAtivo({ id: vendedorB, papel: 'vendedor', lojaId: b.lojaId, contaId: b.contaId, papeisExtras: [] } as never)

  assert.equal(grupoDeA.id, a.grupoId)
  assert.equal(grupoDeB.id, b.grupoId)
  const entrada = (ligado: boolean) => ({ isVendedor: true, ligado, forma: 'sem_forma' as const, cheio: 0, liquido: 0, regra: null, doCadastro: 0.5 })
  assert.equal(paramsDoSimulador(entrada(grupoDeA.simuladorComissaoLigado)), null)
  assert.notEqual(paramsDoSimulador(entrada(grupoDeB.simuladorComissaoLigado)), null)
})
