// Teste de banco: Postgres descartável, como src/lib/estoque-pecas-loja.db.test.ts.
// Leitura da API da fábrica por loja: linha de base, releitura e isolamento entre Contas.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { semearContaBase, semearLoja, nomeDeTeste } from '@/test/semear-conta'
import {
  garantiaDetalhe47391, garantiaDetalhe50315, garantiaResumo47391, garantiaResumo50315,
  pedidoDetalhe34059, pedidoDetalhe36798, pedidoResumo34059, pedidoResumo36798,
} from './exemplos-api.test-data'
import { ErroFabricaApi, type ClienteFabricaApi, type PedidoApi, type PedidoResumoApi } from './cliente'

const url = process.env.TEST_DATABASE_URL
if (!url) throw new Error('TEST_DATABASE_URL não definida — este teste só roda num Postgres descartável')
if (!['localhost', '127.0.0.1'].includes(new URL(url).hostname)) {
  throw new Error('TEST_DATABASE_URL precisa ser loopback (Postgres descartável)')
}
process.env.DATABASE_URL = url

type Db = typeof import('@/lib/db')
type Tx = Parameters<Parameters<Db['db']['transaction']>[0]>[0]
let db: Db['db']
let sincronizarLojaFabricaApi: typeof import('./sincronizar-loja')['sincronizarLojaFabricaApi']

before(async () => {
  ;({ db } = await import('@/lib/db'))
  ;({ sincronizarLojaFabricaApi } = await import('./sincronizar-loja'))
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

const PREFIXO = 'FAPI4'
// Chave só de teste: nada que fica gravado pode conter este texto.
const CHAVE_FALSA = 'chave-falsa-fapi4-0123456789'

// Conta A (lojas X e Y, no mesmo grupo) e Conta B (loja Z).
async function semear(tx: Tx) {
  const a = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'A', cnpj: '11111111000191' })
  const b = await semearContaBase(tx, { prefixo: PREFIXO, nome: 'B', cnpj: '22222222000191' })
  const y = await semearLoja(tx, a.grupoId, nomeDeTeste(PREFIXO, 'A', 'Loja Y'))
  return { grupoA: a.grupoId, grupoB: b.grupoId, x: a.lojaId, y, z: b.lojaId }
}

type Conteudo = { pedidos: PedidoResumoApi[]; detalhes: Record<number, PedidoApi> }
const padrao: Conteudo = {
  pedidos: [pedidoResumo34059, pedidoResumo36798],
  detalhes: { 34059: pedidoDetalhe34059, 36798: pedidoDetalhe36798 },
}

function clienteFalso(c: Conteudo = padrao, falhaGarantia?: ErroFabricaApi): ClienteFabricaApi & { chamadas: string[] } {
  const chamadas: string[] = []
  const garantias = { 47391: garantiaDetalhe47391, 50315: garantiaDetalhe50315 }
  return {
    chamadas,
    listarPedidos: async () => c.pedidos,
    detalhePedido: async id => { chamadas.push(`pedido:${id}`); return c.detalhes[id] },
    listarGarantias: async () => [garantiaResumo47391, garantiaResumo50315],
    detalheGarantia: async id => {
      chamadas.push(`garantia:${id}`)
      if (falhaGarantia) throw falhaGarantia
      return garantias[id as 47391 | 50315]
    },
  }
}

const docs = (tx: Tx, lojaIds: string[]) => linhas(tx, sql`
  select d.tipo, d.numero, d.status, d.anterior_a_integracao as anterior, d.loja_id, d.grupo_id,
         (select count(*)::int from fabrica_documento_itens i where i.documento_id = d.id) as itens
  from fabrica_documentos d where d.loja_id = any(${sql.param(lojaIds)}::uuid[]) order by d.loja_id, d.tipo, d.numero`)

const doc = (rows: Awaited<ReturnType<typeof docs>>, lojaId: string, tipo: string, numero: number) =>
  rows.find(r => r.loja_id === lojaId && r.tipo === tipo && r.numero === numero)

test('linha de base marca o que já chegou e não lê o detalhe', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    const cliente = clienteFalso()
    const r = await sincronizarLojaFabricaApi(tx, s.x, cliente)
    assert.equal(r.status, 'ok')
    assert.equal(r.linhaDeBase, true)
    assert.equal(r.documentos, 4)
    assert.equal(r.detalhesLidos, 2)
    assert.deepEqual(cliente.chamadas.sort(), ['garantia:50315', 'pedido:36798'])
    const rows = await docs(tx, [s.x])
    assert.equal(doc(rows, s.x, 'compra', 34059).anterior, true)
    assert.equal(doc(rows, s.x, 'compra', 34059).itens, 0)
    assert.equal(doc(rows, s.x, 'garantia', 47391).anterior, true)
    assert.equal(doc(rows, s.x, 'garantia', 47391).itens, 0)
    assert.equal(doc(rows, s.x, 'compra', 36798).anterior, false)
    assert.equal(doc(rows, s.x, 'compra', 36798).itens, 1)
    assert.equal(doc(rows, s.x, 'garantia', 50315).anterior, false)
    assert.equal(doc(rows, s.x, 'garantia', 50315).itens, 1)
    assert.equal(doc(rows, s.x, 'compra', 36798).grupo_id, s.grupoA)
    const [sync] = await linhas(tx, sql`select status, erro, documentos, linha_de_base_em is not null as base from fabrica_api_sync_loja where loja_id = ${s.x}`)
    assert.deepEqual({ ...sync }, { status: 'ok', erro: null, documentos: 4, base: true })
  })
})

test('segunda leitura não refaz a linha de base, relê só os abertos e não duplica', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    await sincronizarLojaFabricaApi(tx, s.x, clienteFalso())
    const antes = await docs(tx, [s.x])
    const [{ visto }] = await linhas(tx, sql`select visto_em as visto from fabrica_documentos where loja_id = ${s.x} and numero = 34059`)
    const cliente = clienteFalso()
    const r = await sincronizarLojaFabricaApi(tx, s.x, cliente)
    assert.equal(r.status, 'ok')
    assert.equal(r.linhaDeBase, false)
    // Só os documentos em aberto são relidos; os que já chegaram não.
    assert.equal(r.detalhesLidos, 2)
    assert.deepEqual(cliente.chamadas.sort(), ['garantia:50315', 'pedido:36798'])
    const depois = await docs(tx, [s.x])
    assert.deepEqual(depois.map(d => ({ ...d })), antes.map(d => ({ ...d })))
    const [{ visto: vistoDepois }] = await linhas(tx, sql`select visto_em as visto from fabrica_documentos where loja_id = ${s.x} and numero = 34059`)
    assert.deepEqual(vistoDepois, visto)
  })
})

test('documento que chega depois da linha de base entra com itens', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    await sincronizarLojaFabricaApi(tx, s.x, clienteFalso())
    const retirado: PedidoResumoApi = { ...pedidoResumo36798, status: 'Retirado', payment_status: 'PAGO' }
    const novo: Conteudo = {
      pedidos: [pedidoResumo34059, retirado],
      detalhes: { 34059: pedidoDetalhe34059, 36798: { ...pedidoDetalhe36798, ...retirado, itens: [
        ...pedidoDetalhe36798.itens, { produto_id: 9, produto_nome: 'EXTRA', quantidade: 2, preco_unitario: 5, status: null }] } },
    }
    const cliente = clienteFalso(novo)
    const r = await sincronizarLojaFabricaApi(tx, s.x, cliente)
    assert.equal(r.linhaDeBase, false)
    // 36798 mudou de status; 50315 segue aberta e também é relida. 34059 e 47391 (anteriores) não.
    assert.deepEqual(cliente.chamadas.sort(), ['garantia:50315', 'pedido:36798'])
    const rows = await docs(tx, [s.x])
    const d = doc(rows, s.x, 'compra', 36798)
    assert.equal(d.status, 'Retirado')
    assert.equal(d.anterior, false)
    assert.equal(d.itens, 2)
    assert.equal(doc(rows, s.x, 'compra', 34059).anterior, true)
  })
})

test('isolamento: ler a loja X não cria nem altera linha da Y nem da Z', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    // A Z (Conta B) já tem o mesmo 34059, em outro estado.
    await tx.execute(sql`insert into fabrica_documentos (grupo_id, loja_id, tipo, numero, status)
      values (${s.grupoB}, ${s.z}, 'compra', 34059, 'Separando')`)
    await tx.execute(sql`insert into fabrica_api_sync_loja (loja_id, grupo_id, status) values (${s.z}, ${s.grupoB}, 'ok')`)

    await sincronizarLojaFabricaApi(tx, s.x, clienteFalso())

    const rows = await docs(tx, [s.x, s.y, s.z])
    assert.equal(rows.filter(r => r.loja_id === s.x).length, 4)
    assert.equal(rows.filter(r => r.loja_id === s.y).length, 0)
    const z = rows.filter(r => r.loja_id === s.z)
    assert.equal(z.length, 1)
    assert.equal(z[0].status, 'Separando')
    assert.equal(z[0].anterior, false)
    assert.equal(z[0].itens, 0)
    assert.equal(z[0].grupo_id, s.grupoB)
    const syncs = await linhas(tx, sql`select loja_id, status, linha_de_base_em is not null as base from fabrica_api_sync_loja
      where loja_id = any(${sql.param([s.x, s.y, s.z])}::uuid[])`)
    assert.equal(syncs.length, 2)
    assert.equal(syncs.find(r => r.loja_id === s.z).base, false)
    assert.equal(syncs.find(r => r.loja_id === s.x).base, true)

    // Agora a Z lê o mesmo 34059 da API sem conflito e sem mexer na X.
    const rz = await sincronizarLojaFabricaApi(tx, s.z, clienteFalso())
    assert.equal(rz.status, 'ok')
    const depois = await docs(tx, [s.x, s.y, s.z])
    assert.equal(depois.filter(r => r.loja_id === s.x).length, 4)
    assert.equal(doc(depois, s.z, 'compra', 34059).status, 'Entregue')
    assert.equal(doc(depois, s.z, 'compra', 34059).grupo_id, s.grupoB)
  })
})

test('linha forjada (loja X, grupo da Conta B) não é alterada, não ganha itens e não é contada', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    await tx.execute(sql`insert into fabrica_documentos (grupo_id, loja_id, tipo, numero, status)
      values (${s.grupoB}, ${s.x}, 'compra', 36798, 'Forjado')`)
    const cliente = clienteFalso()
    const r = await sincronizarLojaFabricaApi(tx, s.x, cliente)
    assert.equal(r.status, 'ok')
    assert.equal(r.documentos, 3)
    assert.equal(r.detalhesLidos, 1)
    assert.ok(!cliente.chamadas.includes('pedido:36798'))
    const rows = await docs(tx, [s.x])
    const forjada = doc(rows, s.x, 'compra', 36798)
    assert.equal(forjada.status, 'Forjado')
    assert.equal(forjada.grupo_id, s.grupoB)
    assert.equal(forjada.itens, 0)
    const [{ n }] = await linhas(tx, sql`select count(*)::int as n from fabrica_documentos where loja_id = ${s.x} and grupo_id = ${s.grupoA}`)
    assert.equal(n, 3)
  })
})

test('loja inexistente não grava nada', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    const r = await sincronizarLojaFabricaApi(tx, '00000000-0000-0000-0000-000000000000', clienteFalso())
    assert.equal(r.status, 'erro')
    assert.equal(r.documentos, 0)
    assert.equal((await docs(tx, [s.x, s.y, s.z])).length, 0)
    const [{ n }] = await linhas(tx, sql`select count(*)::int as n from fabrica_api_sync_loja where loja_id = any(${sql.param([s.x, s.y, s.z])}::uuid[])`)
    assert.equal(n, 0)
  })
})

test('erro no meio não lança: grava o erro sem a chave e mantém o que já entrou', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    const r = await sincronizarLojaFabricaApi(tx, s.x, clienteFalso(padrao, new ErroFabricaApi(429, 'Limite de chamadas da fábrica (429)')))
    assert.equal(r.status, 'erro')
    assert.equal(r.erro, 'Limite de chamadas da fábrica (429)')
    const rows = await docs(tx, [s.x])
    assert.equal(rows.filter(d => d.tipo === 'compra').length, 2)
    assert.equal(doc(rows, s.x, 'compra', 36798).itens, 1)
    const [sync] = await linhas(tx, sql`select status, erro, linha_de_base_em from fabrica_api_sync_loja where loja_id = ${s.x}`)
    assert.equal(sync.status, 'erro')
    assert.equal(sync.erro, 'Limite de chamadas da fábrica (429)')
    // Todas as listagens foram lidas e todo documento foi gravado: a linha de base fecha mesmo com o erro.
    assert.notEqual(sync.linha_de_base_em, null)
    assert.ok(!String(sync.erro).includes(CHAVE_FALSA))
  })
})

test('erro que não é da fábrica vira texto fixo, sem texto do driver', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    const cliente: ClienteFabricaApi = { ...clienteFalso(), listarPedidos: async () => { throw new Error(`connect ECONNREFUSED 10.0.0.1 chave=${CHAVE_FALSA}`) } }
    const r = await sincronizarLojaFabricaApi(tx, s.x, cliente)
    assert.equal(r.status, 'erro')
    assert.equal(r.erro, 'Erro ao gravar a leitura da fábrica')
    // Listagem falhou: nada foi classificado, a linha de base continua aberta.
    assert.equal((await docs(tx, [s.x])).length, 0)
    const [aberta] = await linhas(tx, sql`select linha_de_base_em from fabrica_api_sync_loja where loja_id = ${s.x}`)
    assert.equal(aberta.linha_de_base_em, null)
    const [sync] = await linhas(tx, sql`select erro from fabrica_api_sync_loja where loja_id = ${s.x}`)
    assert.equal(sync.erro, 'Erro ao gravar a leitura da fábrica')
    assert.doesNotMatch(String(sync.erro), new RegExp(CHAVE_FALSA))
    assert.doesNotMatch(String(r.erro), new RegExp(CHAVE_FALSA))
  })
})

test('detalhe de um documento no meio falha: os seguintes entram com itens e a linha de base fecha', async () => {
  await emTransacaoDesfeita(async tx => {
    const s = await semear(tx)
    // Ordem lida: 34059 (chegou, anterior), 36798 (aberto), garantias 47391 (anterior) e 50315 (aberta).
    // O detalhe do pedido 36798 (no meio) falha; a garantia 50315, depois dele, precisa entrar.
    const base = clienteFalso()
    const cliente: ClienteFabricaApi = {
      ...base,
      detalhePedido: async id => { if (id === 36798) throw new ErroFabricaApi(500, 'Erro na fábrica (500)'); return base.detalhePedido(id) },
    }
    const r = await sincronizarLojaFabricaApi(tx, s.x, cliente)
    assert.equal(r.status, 'erro')
    assert.equal(r.erro, 'Erro na fábrica (500)')
    assert.equal(r.documentos, 4)
    assert.equal(r.detalhesLidos, 1)
    const rows = await docs(tx, [s.x])
    assert.equal(rows.length, 4)
    assert.equal(doc(rows, s.x, 'compra', 36798).itens, 0)
    assert.equal(doc(rows, s.x, 'garantia', 50315).itens, 1)
    assert.equal(doc(rows, s.x, 'compra', 34059).anterior, true)
    const [sync] = await linhas(tx, sql`select status, erro, linha_de_base_em is not null as base from fabrica_api_sync_loja where loja_id = ${s.x}`)
    assert.deepEqual({ ...sync }, { status: 'erro', erro: 'Erro na fábrica (500)', base: true })
    // O detalhe que falhou fica com detalhe_lido_em nulo e é relido na volta seguinte.
    const [{ lido }] = await linhas(tx, sql`select detalhe_lido_em is not null as lido from fabrica_documentos where loja_id = ${s.x} and numero = 36798`)
    assert.equal(lido, false)
    const volta = clienteFalso()
    const r2 = await sincronizarLojaFabricaApi(tx, s.x, volta)
    assert.equal(r2.status, 'ok')
    assert.equal(r2.linhaDeBase, false)
    assert.equal(doc(await docs(tx, [s.x]), s.x, 'compra', 36798).itens, 1)
  })
})
