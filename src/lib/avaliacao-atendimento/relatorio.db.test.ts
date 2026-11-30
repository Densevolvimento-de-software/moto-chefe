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
let rel: typeof import('@/lib/avaliacao-atendimento/relatorio')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  rel = await import('@/lib/avaliacao-atendimento/relatorio')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows
const SEM_ORIGEM = { ip: null, userAgent: null }

async function avaliar(tx: Tx, vendaId: string, c: { base: { grupoId: string; lojaId: string } ; aux: { id: string } }, nota: number | null) {
  await tx.execute(sql`insert into avaliacoes_atendimento (grupo_id, loja_id, venda_id, codigo, gerado_por, respondida_em,
      nota_1, nota_2, nota_3, nota_4, nota_5, nota_6, nota_7, nota_8, nota_9, nota_10)
    values (${c.base.grupoId}, ${c.base.lojaId}, ${vendaId}, ${vendaId.replace(/-/g, '').slice(0, 22)}, ${c.aux.id},
      ${nota === null ? null : sql`now()`}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota}, ${nota})`)
}
const naData = (tx: Tx, vendaId: string, iso: string) => tx.execute(sql`update vendas set data_venda = ${iso} where id = ${vendaId}`)

test('mês da venda em Brasília: 31/10 às 22h conta em outubro, não em novembro', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVT', nome: 'A', cnpj: '00000000213201' })
    await naData(tx, c.vendaId, '2026-11-01T01:00:00.000Z')
    await naData(tx, c.vendaDoAuxId, '2026-11-15T12:00:00.000Z')
    const escopo = { grupoId: c.base.grupoId, lojaIds: [c.base.lojaId, c.lojaB], usuarioId: c.socio.id }
    assert.deepEqual((await rel.linhasDoRelatorio(escopo, { mes: '2026-10' }, tx)).map(l => l.vendaId), [c.vendaId])
    assert.deepEqual((await rel.linhasDoRelatorio(escopo, { mes: '2026-11' }, tx)).map(l => l.vendaId), [c.vendaDoAuxId])
  })
})

test('linhas trazem link e notas só da resposta; pendente não tem notas', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVT', nome: 'B', cnpj: '00000000213202' })
    const terceira = await c.novaVenda(c.vendedor.id)
    for (const v of [c.vendaId, c.vendaDoAuxId, terceira]) await naData(tx, v, '2026-11-10T12:00:00.000Z')
    await avaliar(tx, c.vendaId, c, 4)
    await avaliar(tx, c.vendaDoAuxId, c, null)
    const escopo = { grupoId: c.base.grupoId, lojaIds: [c.base.lojaId], usuarioId: c.socio.id }
    const r = await rel.relatorioAvaliacoes(escopo, { mes: '2026-11' }, tx)
    assert.deepEqual(r.resumo, { vendas: 3, linksGerados: 2, respondidas: 1 })
    assert.deepEqual(r.semLink.map(s => s.vendaId), [terceira])
    assert.equal(r.respostas[0].media, 4)
    assert.equal(r.respostas[0].cliente, 'Maria Cliente')
  })
})

test('Conta B não aparece, nem forjando a loja dela no filtro ou no escopo de outro grupo', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearCenarioAvaliacao(tx, { prefixo: 'AVT', nome: 'C', cnpj: '00000000213203' })
    const b = await semearCenarioAvaliacao(tx, { prefixo: 'AVT', nome: 'D', cnpj: '00000000213204' })
    for (const v of [a.vendaId, b.vendaId]) await naData(tx, v, '2026-11-10T12:00:00.000Z')
    const escopoA = { grupoId: a.base.grupoId, lojaIds: [a.base.lojaId], usuarioId: a.socio.id }
    assert.deepEqual(await rel.linhasDoRelatorio(escopoA, { mes: '2026-11', lojaId: b.base.lojaId }, tx), [])
    const ids = (await rel.linhasDoRelatorio(escopoA, { mes: '2026-11' }, tx)).map(l => l.vendaId)
    assert.ok(!ids.includes(b.vendaId))
    // Loja de B no escopo com o grupo de A: a consulta prende a loja ao grupo.
    const forjado = { ...escopoA, lojaIds: [a.base.lojaId, b.base.lojaId] }
    assert.ok(!(await rel.linhasDoRelatorio(forjado, { mes: '2026-11' }, tx)).some(l => l.vendaId === b.vendaId))
  })
})

test('ligar a avaliação: só sócio do grupo; aux_adm e sócio de outra Conta recusados', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearCenarioAvaliacao(tx, { prefixo: 'AVT', nome: 'E', cnpj: '00000000213205', ligada: false })
    const b = await semearCenarioAvaliacao(tx, { prefixo: 'AVT', nome: 'F', cnpj: '00000000213206' })
    assert.deepEqual(await rel.ligarAvaliacaoAtendimento(a.aux, a.base.grupoId, true, SEM_ORIGEM, tx), { ok: false, erro: 'Sem permissão.' })
    assert.deepEqual(await rel.ligarAvaliacaoAtendimento(b.socio, a.base.grupoId, true, SEM_ORIGEM, tx), { ok: false, erro: 'Sem permissão.' })
    assert.equal(await rel.avaliacaoLigadaNoGrupo(a.base.grupoId, tx), false)
    assert.deepEqual(await rel.ligarAvaliacaoAtendimento(a.socio, a.base.grupoId, true, SEM_ORIGEM, tx), { ok: true })
    assert.equal(await rel.avaliacaoLigadaNoGrupo(a.base.grupoId, tx), true)
    const [log] = await linhas(tx, sql`select detalhe from log_acoes where tipo = 'avaliacao_atendimento_ligada' and grupo_id = ${a.base.grupoId}`)
    assert.deepEqual(log.detalhe, { ligada: true })
  })
})
