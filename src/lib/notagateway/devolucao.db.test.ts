// Teste de banco: roda contra o Postgres descartável do CI (job `banco` do ci.yml).
// Como montar local: ver o cabeçalho de src/lib/pedido-venda.db.test.ts.
// Tabela notas_fiscais_devolucao (NF de devolução, migração 0230).
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearUsuario } from '@/test/semear-conta'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']

before(async () => {
  ;({ db } = await import('@/lib/db'))
})

after(async () => {
  await (globalThis as { __pgPool?: { end(): Promise<void> } }).__pgPool?.end()
})

class Desfazer extends Error {}

async function emTransacaoDesfeita(fn: (tx: Tx) => Promise<void>) {
  await assert.rejects(db.transaction(async tx => { await fn(tx); throw new Desfazer() }), Desfazer)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const linhas = async (tx: Tx, q: ReturnType<typeof sql>) => ((await tx.execute(q)) as unknown as { rows: any[] }).rows

async function semearConta(tx: Tx, nome: string, cnpj: string) {
  const base = await semearContaBase(tx, { prefixo: 'NFDEV', nome, cnpj })
  const vendId = await semearUsuario(tx, base, { papel: 'vendedor', rotulo: 'vend' })
  const [modelo] = await linhas(tx, sql`insert into modelos (marca, modelo, categoria, potencia_w, motor, velocidade_max)
    values ('M', ${'NFDEV' + nome}, 'autopropelido', '1000', 'hub', '32') returning id`)
  return { grupoId: base.grupoId, lojaId: base.lojaId, vendId, modeloId: modelo.id as string }
}

async function semearVenda(tx: Tx, c: Awaited<ReturnType<typeof semearConta>>, chassi: string) {
  const [moto] = await linhas(tx, sql`insert into motos (chassi, modelo_id, loja_id, cor, nota_fiscal_entrada, status, disponibilidade)
    values (${chassi}, ${c.modeloId}, ${c.lojaId}, 'CINZA', '1', 'vendida', 'vendida') returning id`)
  const [pedido] = await linhas(tx, sql`insert into pedidos_venda (moto_id, loja_id, vendedor_id) values (${moto.id}, ${c.lojaId}, ${c.vendId}) returning id`)
  const [venda] = await linhas(tx, sql`insert into vendas (pedido_venda_id, moto_id, loja_id, vendedor_id, efetivado_por, cliente_nome, cliente_cpf, valor, forma_pagamento)
    values (${pedido.id}, ${moto.id}, ${c.lojaId}, ${c.vendId}, ${c.vendId}, 'Cliente', '52998224725', 1000, 'pix') returning id, numero`)
  return { id: venda.id as string, numero: venda.numero as number }
}

async function semearNota(tx: Tx, venda: { id: string, numero: number }, grupoId: string, idExterno: string, status: string) {
  const [nota] = await linhas(tx, sql`insert into notas_fiscais_saida (venda_id, venda_numero, grupo_id, id_externo, ambiente, status, payload)
    values (${venda.id}, ${venda.numero}, ${grupoId}, ${idExterno}, 'Producao', ${status}, '{}'::jsonb) returning id`)
  return nota.id as string
}

function inserirDevolucao(tx: Tx, o: {
  notaId: string, grupoId: string, vendaId: string | null, vendaNumero: number, idExterno: string, ambiente: string, status: string,
  chassi?: string | null,
}) {
  return tx.execute(sql`insert into notas_fiscais_devolucao
      (nota_original_id, grupo_id, venda_id, venda_numero, cliente_nome, chassi, id_externo, ambiente, status, motivo, payload)
    values (${o.notaId}, ${o.grupoId}, ${o.vendaId}, ${o.vendaNumero}, 'Cliente', ${o.chassi ?? null}, ${o.idExterno}, ${o.ambiente}, ${o.status},
      'devolução do cliente', '{}'::jsonb)`)
}

test('uma devolução viva por nota e ambiente', async () => {
  await emTransacaoDesfeita(async tx => {
    const conta = await semearConta(tx, 'A', '00000000230001')
    const venda = await semearVenda(tx, conta, 'NFDEVVIVA')
    const nota = await semearNota(tx, venda, conta.grupoId, 'NFDEV-ORIG-1', 'Autorizada')
    const base = { notaId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero, ambiente: 'Producao' }

    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-D1', status: 'Enviando' })
    // Insert recusado aborta a transação do Postgres: o savepoint (transação aninhada) protege o resto do teste.
    await assert.rejects(
      tx.transaction(async sp => { await inserirDevolucao(sp, { ...base, idExterno: 'NFDEV-D2', status: 'Enviando' }) }),
      (e: Error & { cause?: Error }) => /notas_fiscais_devolucao_uma_viva_idx/.test(`${e.message} ${e.cause?.message ?? ''}`),
    )

    // Negada libera a vez.
    await tx.execute(sql`update notas_fiscais_devolucao set status = 'Negada' where id_externo = 'NFDEV-D1'`)
    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-D3', status: 'Enviando' })
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 2)
  })
})

test('homologação e produção não se travam', async () => {
  await emTransacaoDesfeita(async tx => {
    const conta = await semearConta(tx, 'H', '00000000230002')
    const venda = await semearVenda(tx, conta, 'NFDEVAMB')
    const nota = await semearNota(tx, venda, conta.grupoId, 'NFDEV-ORIG-2', 'Autorizada')
    const base = { notaId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero, status: 'Enviando' }

    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-HOM', ambiente: 'Homologacao' })
    await inserirDevolucao(tx, { ...base, idExterno: 'NFDEV-PRO', ambiente: 'Producao' })
    const [r] = await linhas(tx, sql`select count(*)::int as n from notas_fiscais_devolucao where nota_original_id = ${nota}`)
    assert.equal(r.n, 2)
  })
})

test('a devolução sobrevive à venda', async () => {
  await emTransacaoDesfeita(async tx => {
    const conta = await semearConta(tx, 'S', '00000000230003')
    const venda = await semearVenda(tx, conta, 'NFDEVSOBREV')
    const nota = await semearNota(tx, venda, conta.grupoId, 'NFDEV-ORIG-3', 'Autorizada')
    await inserirDevolucao(tx, {
      notaId: nota, grupoId: conta.grupoId, vendaId: venda.id, vendaNumero: venda.numero,
      idExterno: 'NFDEV-SOBREV', ambiente: 'Producao', status: 'Autorizada', chassi: 'NFDEVSOBREV',
    })

    // A venda apagada leva a NF de saída original (venda_id nulo), não a devolução.
    await tx.execute(sql`delete from vendas where id = ${venda.id}`)

    const [d] = await linhas(tx, sql`select venda_id, venda_numero, cliente_nome, chassi from notas_fiscais_devolucao where id_externo = 'NFDEV-SOBREV'`)
    assert.ok(d, 'a devolução some junto com a venda')
    assert.equal(d.venda_id, null)
    assert.equal(d.venda_numero, venda.numero)
    assert.equal(d.cliente_nome, 'Cliente')
    assert.equal(d.chassi, 'NFDEVSOBREV')
  })
})
