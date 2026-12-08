import { test } from 'node:test'
import assert from 'node:assert/strict'

import { criarClienteFabricaApi, ErroFabricaApi } from './cliente'

const CHAVE = 'mcb_live_' + 'T'.repeat(40)

type Chamada = { url: string; headers: Record<string, string> }

function fetchFalso(respostas: Response[]) {
  const chamadas: Chamada[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    chamadas.push({ url: String(url), headers: { ...(init?.headers as Record<string, string>) } })
    const r = respostas.shift()
    if (!r) throw new Error('sem resposta combinada')
    return r
  }) as typeof fetch
  return { f, chamadas }
}

const json = (corpo: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...headers } })

test('manda X-API-KEY e chama /pedidos', async () => {
  const { f, chamadas } = fetchFalso([json({ status: 'ok', pedidos: [{ id: 1, numero: 10, itens: 1 }] })])
  const cliente = criarClienteFabricaApi(CHAVE, { fetch: f })
  const pedidos = await cliente.listarPedidos()
  assert.equal(pedidos.length, 1)
  assert.equal(chamadas[0].url, 'https://motochefebrasil.store/api/v1/pedidos')
  assert.equal(chamadas[0].headers['X-API-KEY'], CHAVE)
  assert.equal(chamadas[0].url.includes(CHAVE), false)
})

test('detalheGarantia devolve os itens com chassi', async () => {
  const { f, chamadas } = fetchFalso([json({ status: 'ok', garantia: { id: 47391, numero: 5, itens: [{ chassi: 'CH123' }] } })])
  const g = await criarClienteFabricaApi(CHAVE, { fetch: f }).detalheGarantia(47391)
  assert.equal(g.itens[0].chassi, 'CH123')
  assert.ok(chamadas[0].url.endsWith('/garantias/47391'))
})

test('detalhePedido e listarGarantias leem os campos certos', async () => {
  const { f } = fetchFalso([
    json({ status: 'ok', pedido: { id: 7, itens: [] } }),
    json({ status: 'ok', garantias: [{ id: 3 }] }),
  ])
  const c = criarClienteFabricaApi(CHAVE, { fetch: f })
  assert.equal((await c.detalhePedido(7)).id, 7)
  assert.equal((await c.listarGarantias())[0].id, 3)
})

test('429 com Retry-After espera e repete uma vez; o segundo 429 lança', async () => {
  const esperas: number[] = []
  const { f, chamadas } = fetchFalso([
    json({ status: 'error', message: 'limite' }, 429, { 'Retry-After': '2' }),
    json({ status: 'ok', pedidos: [] }),
  ])
  const c = criarClienteFabricaApi(CHAVE, { fetch: f, esperar: async ms => { esperas.push(ms) } })
  assert.deepEqual(await c.listarPedidos(), [])
  assert.deepEqual(esperas, [2000])
  assert.equal(chamadas.length, 2)

  const dois = fetchFalso([
    json({ status: 'error', message: 'limite' }, 429, { 'Retry-After': '2' }),
    json({ status: 'error', message: 'limite' }, 429, { 'Retry-After': '2' }),
  ])
  const esperas2: number[] = []
  const c2 = criarClienteFabricaApi(CHAVE, { fetch: dois.f, esperar: async ms => { esperas2.push(ms) } })
  await assert.rejects(c2.listarPedidos(), (e: unknown) => e instanceof ErroFabricaApi && e.status === 429)
  assert.deepEqual(esperas2, [2000])
})

test('401 vira ErroFabricaApi com mensagem fixa', async () => {
  const { f } = fetchFalso([json({ status: 'error', message: 'x' }, 401)])
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.status === 401 && e.message === 'Chave recusada pela fábrica (401)')
})

test('a chave no corpo do erro não chega à mensagem', async () => {
  const { f } = fetchFalso([json({ status: 'error', message: `chave ${CHAVE} inválida` }, 422)])
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.status === 422 && !e.message.includes(CHAVE) && !e.message.includes('TTTTTTTT'))
})

test('mensagem é cortada em 200 caracteres', async () => {
  const { f } = fetchFalso([json({ status: 'error', message: 'a'.repeat(500) }, 422)])
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.message.length === 200)
})

test('resposta não-JSON vira HTTP <status>', async () => {
  const { f } = fetchFalso([new Response('<html>erro</html>', { status: 500 })])
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.status === 500 && e.message === 'HTTP 500')
})

test('403, 404 e 429 usam a mensagem da lista documentada, nunca a do corpo', async () => {
  const caso = async (status: number, esperada: string) => {
    const respostas = [json({ status: 'error', message: 'GET /api/v1/pedidos/9 nao existe' }, status)]
    if (status === 429) respostas.push(json({ status: 'error', message: 'x' }, 429))
    const { f } = fetchFalso(respostas)
    const c = criarClienteFabricaApi(CHAVE, { fetch: f, esperar: async () => {} })
    await assert.rejects(c.detalhePedido(9), (e: unknown) => e instanceof ErroFabricaApi && e.status === status && e.message === esperada)
  }
  await caso(403, 'Chave sem acesso ou loja bloqueada na fábrica (403)')
  await caso(404, 'Não encontrado na fábrica (404)')
  await caso(429, 'Limite de chamadas da fábrica (429)')
})

test('500 com message no JSON vira HTTP 500; 422 sem message vira HTTP 422', async () => {
  const a = fetchFalso([json({ status: 'error', message: 'detalhe interno' }, 500)])
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: a.f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.message === 'HTTP 500')
  const b = fetchFalso([json({ status: 'error' }, 422)])
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: b.f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.message === 'HTTP 422')
})

test('200 sem a chave esperada lança Resposta inesperada', async () => {
  const casos: Array<[unknown, (c: ReturnType<typeof criarClienteFabricaApi>) => Promise<unknown>]> = [
    [{ status: 'ok' }, c => c.listarPedidos()],
    [{ status: 'ok', garantias: {} }, c => c.listarGarantias()],
    [{ status: 'ok' }, c => c.detalhePedido(1)],
    [{ status: 'ok', pedido: { id: 1 } }, c => c.detalhePedido(1)],
    [{ status: 'ok', garantia: { id: 1, itens: 'x' } }, c => c.detalheGarantia(1)],
  ]
  for (const [corpo, chamar] of casos) {
    const { f } = fetchFalso([json(corpo)])
    await assert.rejects(chamar(criarClienteFabricaApi(CHAVE, { fetch: f })), (e: unknown) =>
      e instanceof ErroFabricaApi && e.status === 200 && e.message === 'Resposta inesperada da fábrica')
  }
})

test('fetch que falha vira Sem conexão, sem o texto cru', async () => {
  const f = (async () => { throw new Error(`ECONNRESET ${CHAVE}`) }) as typeof fetch
  await assert.rejects(criarClienteFabricaApi(CHAVE, { fetch: f }).listarPedidos(), (e: unknown) =>
    e instanceof ErroFabricaApi && e.status === 0 && e.message === 'Sem conexão com a fábrica')
})
