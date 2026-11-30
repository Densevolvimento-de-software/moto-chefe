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
let link: typeof import('@/lib/avaliacao-atendimento/link')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  link = await import('@/lib/avaliacao-atendimento/link')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows
const SEM_ORIGEM = { ip: null, userAgent: null }
const avaliacoesDa = (tx: Tx, vendaId: string) => linhas(tx, sql`select * from avaliacoes_atendimento where venda_id = ${vendaId}`)

test('aux da loja gera o link uma vez só, com grupo e loja da venda', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'A', cnpj: '00000000213001' })
    const r1 = await link.gerarLinkAvaliacao(c.aux, c.vendaId, SEM_ORIGEM, tx)
    assert.equal(r1.ok, true)
    const r2 = await link.gerarLinkAvaliacao(c.aux, c.vendaId, SEM_ORIGEM, tx)
    assert.deepEqual(r2, r1)
    const [a, ...resto] = await avaliacoesDa(tx, c.vendaId)
    assert.equal(resto.length, 0)
    assert.equal(a.grupo_id, c.base.grupoId)
    assert.equal(a.loja_id, c.base.lojaId)
    assert.equal(a.gerado_por, c.aux.id)
    assert.ok(r1.ok && r1.link.endsWith(`/avaliacao/${a.codigo}`))
  })
})

test('sócio do grupo também gera', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'B', cnpj: '00000000213002' })
    assert.equal((await link.gerarLinkAvaliacao(c.socio, c.vendaId, SEM_ORIGEM, tx)).ok, true)
  })
})

test('recusa com a mesma frase: vendedor, aux que é o vendedor, aux de outra loja, outra Conta, grupo desligado', async () => {
  await emTransacaoDesfeita(async tx => {
    const a = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'C', cnpj: '00000000213003' })
    const b = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'D', cnpj: '00000000213004' })
    const desligado = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'E', cnpj: '00000000213005', ligada: false })
    const casos: [string, Parameters<typeof link.gerarLinkAvaliacao>[0], string][] = [
      ['vendedor', a.vendedor, a.vendaId],
      ['aux vendedor da venda', a.aux, a.vendaDoAuxId],
      ['aux de outra loja', a.auxLojaB, a.vendaId],
      ['sócio da Conta B', b.socio, a.vendaId],
      ['grupo desligado', desligado.aux, desligado.vendaId],
      ['id que não é uuid', a.aux, 'x'],
      ['id inexistente', a.aux, '00000000-0000-0000-0000-000000000000'],
    ]
    for (const [nome, usuario, vendaId] of casos) {
      assert.deepEqual(await link.gerarLinkAvaliacao(usuario, vendaId, SEM_ORIGEM, tx), { ok: false, erro: 'Venda não encontrada.' }, nome)
    }
    for (const v of [a.vendaId, a.vendaDoAuxId, desligado.vendaId]) assert.equal((await avaliacoesDa(tx, v)).length, 0)
  })
})

test('o log registra a venda e não o código', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'F', cnpj: '00000000213006' })
    await link.gerarLinkAvaliacao(c.aux, c.vendaId, SEM_ORIGEM, tx)
    const [a] = await avaliacoesDa(tx, c.vendaId)
    const logs = await linhas(tx, sql`select detalhe::text as d, grupo_id, conta_id from log_acoes
      where tipo = 'avaliacao_link_gerado' and usuario_id = ${c.aux.id}`)
    assert.equal(logs.length, 1)
    assert.ok(logs[0].d.includes(c.vendaId))
    assert.ok(!logs[0].d.includes(a.codigo))
    assert.equal(logs[0].grupo_id, c.base.grupoId)
    assert.equal(logs[0].conta_id, c.base.contaId)
  })
})

test('estado para o gestor: sem link, pendente, respondida; e null para quem vendeu', async () => {
  await emTransacaoDesfeita(async tx => {
    const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVL', nome: 'G', cnpj: '00000000213007' })
    assert.deepEqual(await link.avaliacaoDaVendaParaGestor(c.aux, c.vendaId, tx), { estado: 'sem_link' })
    await link.gerarLinkAvaliacao(c.aux, c.vendaId, SEM_ORIGEM, tx)
    const pend = await link.avaliacaoDaVendaParaGestor(c.aux, c.vendaId, tx)
    assert.equal(pend?.estado, 'pendente')
    assert.equal(pend?.estado === 'pendente' && pend.geradoPor, 'aux')
    await tx.execute(sql`update avaliacoes_atendimento set respondida_em = now(), comentario = 'ok',
      nota_1 = 5, nota_2 = 5, nota_3 = 5, nota_4 = 5, nota_5 = 5, nota_6 = 4, nota_7 = 4, nota_8 = 4, nota_9 = 4, nota_10 = 4
      where venda_id = ${c.vendaId}`)
    const resp = await link.avaliacaoDaVendaParaGestor(c.aux, c.vendaId, tx)
    assert.equal(resp?.estado, 'respondida')
    if (resp?.estado === 'respondida') {
      assert.equal(resp.media, 4.5)
      assert.deepEqual(resp.notas, [5, 5, 5, 5, 5, 4, 4, 4, 4, 4])
      assert.equal(resp.comentario, 'ok')
    }
    // Review Focus 1: o vendedor da venda (mesmo aux_adm) e o vendedor puro recebem null, sem link.
    assert.equal(await link.avaliacaoDaVendaParaGestor(c.vendedor, c.vendaId, tx), null)
    await link.gerarLinkAvaliacao(c.socio, c.vendaDoAuxId, SEM_ORIGEM, tx)
    assert.equal(await link.avaliacaoDaVendaParaGestor(c.aux, c.vendaDoAuxId, tx), null)
  })
})
