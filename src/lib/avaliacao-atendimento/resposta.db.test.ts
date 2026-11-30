// Teste de banco: Postgres descartável (roteiro no topo de src/lib/efetivar-pedido.db.test.ts).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearCenarioAvaliacao } from '@/test/semear-avaliacao'
import { apagarContasSemeadas } from '@/test/semear-conta'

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
let resposta: typeof import('@/lib/avaliacao-atendimento/resposta')

before(async () => {
  ;({ db } = await import('@/lib/db'))
  link = await import('@/lib/avaliacao-atendimento/link')
  resposta = await import('@/lib/avaliacao-atendimento/resposta')
})
after(async () => { await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end() })

class Desfazer extends Error {}
async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Pick<Tx, 'execute'>, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows
const SEM_ORIGEM = { ip: null, userAgent: null }
const notas = [5, 4, 3, 2, 1, 5, 4, 3, 2, 1]

async function comLink(tx: Tx, nome: string, cnpj: string, ligada = true) {
  const c = await semearCenarioAvaliacao(tx, { prefixo: 'AVR', nome, cnpj })
  const r = await link.gerarLinkAvaliacao(c.aux, c.vendaId, SEM_ORIGEM, tx)
  assert.ok(r.ok)
  if (!ligada) await tx.execute(sql`update grupos set avaliacao_atendimento_ativa = false where id = ${c.base.grupoId}`)
  return { c, codigo: r.link.split('/avaliacao/')[1] }
}

test('código mal formado ou inexistente é inválido', async () => {
  await emTransacaoDesfeita(async tx => {
    assert.deepEqual(await resposta.avaliacaoPublica('../x', tx), { estado: 'invalido' })
    assert.deepEqual(await resposta.avaliacaoPublica('A'.repeat(22), tx), { estado: 'invalido' })
    assert.equal(await resposta.responderAvaliacao('A'.repeat(22), { notas }, tx), 'invalido')
  })
})

test('aberta mostra a loja e só o primeiro nome do vendedor', async () => {
  await emTransacaoDesfeita(async tx => {
    const { c, codigo } = await comLink(tx, 'A', '00000000213101')
    const [loja] = await linhas(tx, sql`select nome from lojas where id = ${c.base.lojaId}`)
    assert.deepEqual(await resposta.avaliacaoPublica(codigo, tx), { estado: 'aberta', loja: loja.nome, vendedor: 'João' })
  })
})

test('grava uma vez; a segunda resposta não muda nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const { c, codigo } = await comLink(tx, 'B', '00000000213102')
    assert.equal(await resposta.responderAvaliacao(codigo, { notas, comentario: ' ótimo ' }, tx), 'gravada')
    assert.equal(await resposta.responderAvaliacao(codigo, { notas: Array(10).fill(5), comentario: 'outro' }, tx), 'ja_respondida')
    const [a] = await linhas(tx, sql`select * from avaliacoes_atendimento where venda_id = ${c.vendaId}`)
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => a[`nota_${i}`]), notas)
    assert.equal(a.comentario, 'ótimo')
    assert.ok(a.respondida_em)
    assert.deepEqual(await resposta.avaliacaoPublica(codigo, tx), { estado: 'respondida' })
  })
})

test('nota inválida não grava, e campo a mais no pedido é ignorado', async () => {
  await emTransacaoDesfeita(async tx => {
    const { c, codigo } = await comLink(tx, 'C', '00000000213103')
    const r = await resposta.responderAvaliacao(codigo, { notas: [6, ...notas.slice(1)] }, tx)
    assert.equal(typeof r === 'object' && 'erro' in r, true)
    const outra = await semearCenarioAvaliacao(tx, { prefixo: 'AVR', nome: 'C2', cnpj: '00000000213104' })
    assert.equal(await resposta.responderAvaliacao(codigo, { notas, grupo_id: outra.base.grupoId, venda_id: outra.vendaId, respondida_em: '2000-01-01' }, tx), 'gravada')
    const [a] = await linhas(tx, sql`select grupo_id, venda_id, respondida_em from avaliacoes_atendimento where codigo = ${codigo}`)
    assert.equal(a.grupo_id, c.base.grupoId)
    assert.equal(a.venda_id, c.vendaId)
    assert.notEqual(new Date(a.respondida_em).getFullYear(), 2000)
  })
})

test('grupo desligado depois de gerar: o link enviado continua valendo', async () => {
  await emTransacaoDesfeita(async tx => {
    const { codigo } = await comLink(tx, 'D', '00000000213105', false)
    assert.equal((await resposta.avaliacaoPublica(codigo, tx)).estado, 'aberta')
    assert.equal(await resposta.responderAvaliacao(codigo, { notas }, tx), 'gravada')
  })
})

test('dois envios ao mesmo tempo gravam uma vez só', async () => {
  // Fora de transação desfeita: cada envio precisa da sua conexão. Limpa no finally.
  let contaId: string | null = null
  try {
    const { c, codigo } = await db.transaction(async tx => comLink(tx, 'E', '00000000213106'))
    contaId = c.base.contaId
    const rs = await Promise.all([
      resposta.responderAvaliacao(codigo, { notas }),
      resposta.responderAvaliacao(codigo, { notas: Array(10).fill(5) }),
    ])
    assert.deepEqual([...rs].sort(), ['gravada', 'ja_respondida'])
  } finally {
    if (contaId) {
      await db.transaction(async tx => {
        const lojas = sql`(select l.id from lojas l join grupos g on g.id = l.grupo_id where g.conta_id = ${contaId})`
        await tx.execute(sql`delete from log_acoes where conta_id = ${contaId}`)
        await tx.execute(sql`delete from avaliacoes_atendimento where loja_id in ${lojas}`)
        await tx.execute(sql`delete from vendas where loja_id in ${lojas}`)
        await tx.execute(sql`delete from pedidos_venda where loja_id in ${lojas}`)
        await tx.execute(sql`delete from motos where loja_id in ${lojas}`)
        await tx.execute(sql`delete from modelos where modelo like 'AVR E %'`)
        await apagarContasSemeadas(tx, { contaIds: [contaId!], prefixo: 'AVR' })
      })
    }
  }
})
