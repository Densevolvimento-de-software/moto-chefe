// Teste de banco: Postgres descartável (roteiro no topo de src/lib/efetivar-pedido.db.test.ts).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearCenarioAvaliacao } from '@/test/semear-avaliacao'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let minhaAvaliacao: typeof import('@/lib/avaliacao-atendimento/do-vendedor')['minhaAvaliacao']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ minhaAvaliacao } = await import('@/lib/avaliacao-atendimento/do-vendedor'))
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

type Cenario = Awaited<ReturnType<typeof semearCenarioAvaliacao>>
async function vendaAvaliada(tx: Tx, c: Cenario, vendedorId: string, nota: number, comentario: string | null) {
  const vendaId = await c.novaVenda(vendedorId)
  await tx.execute(sql`update vendas set data_venda = '2026-11-10T12:00:00.000Z' where id = ${vendaId}`)
  await tx.execute(sql`insert into avaliacoes_atendimento (grupo_id, loja_id, venda_id, codigo, gerado_por, respondida_em, comentario,
      nota_1, nota_2, nota_3, nota_4, nota_5, nota_6, nota_7, nota_8, nota_9, nota_10)
    values (${c.base.grupoId}, ${c.base.lojaId}, ${vendaId}, ${vendaId.replace(/-/g, '').slice(0, 22)}, ${c.socio.id}, now(), ${comentario},
      ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota})`)
}

test('duas avaliações: sem números; a terceira libera média, itens e comentários', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVV', nome: 'A', cnpj: '00000000213301' })
    await vendaAvaliada(tx, c, c.vendedor.id, 5, 'gostei')
    await vendaAvaliada(tx, c, c.vendedor.id, 4, null)
    await vendaAvaliada(tx, c, c.aux.id, 1, 'de outro vendedor')
    assert.deepEqual(await minhaAvaliacao(c.vendedor.id, c.base.grupoId, '2026-11', tx), { ligada: true, avaliacoes: 2, suficiente: false })
    await vendaAvaliada(tx, c, c.vendedor.id, 3, 'ok')
    const m = await minhaAvaliacao(c.vendedor.id, c.base.grupoId, '2026-11', tx)
    assert.ok(m.ligada && m.suficiente)
    assert.equal(m.avaliacoes, 3)
    assert.equal(m.media, 4)
    assert.deepEqual([...m.comentarios].sort(), ['gostei', 'ok'])
    assert.deepEqual(Object.keys(m).sort(), ['avaliacoes', 'comentarios', 'ligada', 'media', 'porItem', 'suficiente'])
    assert.deepEqual(await minhaAvaliacao(c.vendedor.id, c.base.grupoId, '2026-10', tx), { ligada: true, avaliacoes: 0, suficiente: false })
  })
})

test('grupo desligado: o card não aparece', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVV', nome: 'B', cnpj: '00000000213302', ligada: false })
    assert.deepEqual(await minhaAvaliacao(c.vendedor.id, c.base.grupoId, '2026-11', tx), { ligada: false })
  })
})
