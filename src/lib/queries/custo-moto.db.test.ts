// Teste de banco: o custo da moto sem preço de compra sai da precificação da LOJA da venda (#882), que alimenta o DRE, o Financeiro
// e a API. Duas lojas do mesmo grupo com custos diferentes para o mesmo modelo, cada uma com a soma dela.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { cnpjDeTeste, semearContaBase, semearLoja, semearModelo, semearUsuario, semearVenda } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname)) throw new Error('Use somente Postgres descartável local')
process.env.DATABASE_URL = url

let db: typeof import('@/lib/db')['db']
let custo: typeof import('@/lib/queries/custo-moto')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  custo = await import('@/lib/queries/custo-moto')
})
after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

/** Venda de uma moto do `modeloId`; `custoDaLoja` grava a precificação do modelo na loja (ativa ou não), `precoCompra` o custo da própria moto. */
async function venda(tx: Tx, modeloId: string, lojaId: string, usuarioId: string, o: { custoDaLoja?: string; ativo?: boolean; precoCompra?: string } = {}) {
  const vendaId = await semearVenda(tx, lojaId, usuarioId, null, modeloId)
  if (o.custoDaLoja) {
    await tx.execute(sql`insert into precificacao_loja (loja_id, nome, valor_minimo, custo, ativo)
      select ${lojaId}, md.modelo, 1, ${o.custoDaLoja}, ${o.ativo ?? true} from modelos md where md.id = ${modeloId}
      and not exists (select 1 from precificacao_loja p where p.loja_id = ${lojaId} and p.nome = md.modelo)`)
  }
  if (o.precoCompra) await tx.execute(sql`update motos set preco_compra = ${o.precoCompra} where id = (select moto_id from vendas where id = ${vendaId})`)
}

const porLoja = async (tx: Tx, lojaIds: string[]) => Object.fromEntries((((await tx.execute(sql`
  select vendas.loja_id as loja, ${custo.somaCustoMotoExpr()} as custo, ${custo.qtdSemCustoExpr()} as sem_custo
  from vendas join motos on motos.id = vendas.moto_id
  where vendas.loja_id = any(${sql.param(lojaIds)}::uuid[]) group by vendas.loja_id`)) as unknown as { rows: { loja: string; custo: string; sem_custo: string }[] }).rows)
  .map(r => [r.loja, [Number(r.custo), Number(r.sem_custo)]]))

test('o custo cai para a precificação da loja que vendeu: a loja vizinha do grupo, a sem preço, a desativada e a moto com preço de compra', async () => {
  await assert.rejects(db.transaction(async tx => {
    const base = await semearContaBase(tx, { prefixo: 'CM882', nome: 'A', cnpj: cnpjDeTeste() })
    const usuario = await semearUsuario(tx, base, { papel: 'aux_adm' })
    const modelo = await semearModelo(tx, 'CM882 modelo')
    const [a, b, semPreco, desativado] = [base.lojaId, await semearLoja(tx, base.grupoId, 'CM882 B'), await semearLoja(tx, base.grupoId, 'CM882 C'), await semearLoja(tx, base.grupoId, 'CM882 D')]
    await venda(tx, modelo, a, usuario, { custoDaLoja: '8000' })
    await venda(tx, modelo, a, usuario, { custoDaLoja: '8000' })
    await venda(tx, modelo, b, usuario, { custoDaLoja: '9000' })
    await venda(tx, modelo, a, usuario, { custoDaLoja: '8000', precoCompra: '5000' })
    await venda(tx, modelo, semPreco, usuario)
    await venda(tx, modelo, desativado, usuario, { custoDaLoja: '7000', ativo: false })

    assert.deepEqual(await porLoja(tx, [a, b, semPreco, desativado]), {
      [a]: [21000, 0], // 8000 + 8000 + 5000: o preço de compra da moto vence a precificação
      [b]: [9000, 0],
      [semPreco]: [0, 1], // sem custo em lugar nenhum: conta como "sem custo", e não com o de outra loja
      [desativado]: [0, 1],
    })
    throw new Desfazer()
  }), Desfazer)
})
