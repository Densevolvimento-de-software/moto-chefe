import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { criarPreferencia } from './cliente'

const ID = '0b0f6f1e-1111-4222-8333-944455556666'
const RETORNO = 'https://app.teste/mensalidade'
const PEDIDO = {
  mensalidadeId: ID, titulo: 'Mensalidade', valor: 399, dia: '2026-12-28', emailPagador: null,
  urlNotificacao: 'https://app.teste/aviso', urlRetorno: RETORNO,
}

function trocarFetch(t: TestContext) {
  process.env.MP_ACCESS_TOKEN = 'token-de-teste'
  return t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ id: 'pref', init_point: 'https://mp.teste/pref' })))
}

// O acréscimo pode voltar a zero: sem o dia na chave, o link no valor base teria a mesma chave do 1º, já encerrado.
test('a chave de idempotência junta cobrança, valor e dia: o mesmo valor em outro dia muda a chave', async t => {
  const fetch = trocarFetch(t)
  for (const dia of ['2026-12-15', '2026-12-28', '2026-12-28']) await criarPreferencia({ ...PEDIDO, dia })
  assert.deepEqual(
    fetch.mock.calls.map(c => new Headers(c.arguments[1]?.headers).get('X-Idempotency-Key')),
    [`${ID}-399.00-2026-12-15`, `${ID}-399.00-2026-12-28`, `${ID}-399.00-2026-12-28`],
  )
})

test('com endereço https, o link pede a volta ao MOVA nos três resultados, com retorno automático', async t => {
  const fetch = trocarFetch(t)
  await criarPreferencia(PEDIDO)
  const { back_urls, auto_return } = JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body))
  assert.deepEqual({ back_urls, auto_return }, { back_urls: { success: RETORNO, pending: RETORNO, failure: RETORNO }, auto_return: 'approved' })
})

// O Mercado Pago não aceita localhost no retorno.
test('em http o link é criado sem os campos de volta', async t => {
  const fetch = trocarFetch(t)
  const pref = await criarPreferencia({ ...PEDIDO, urlRetorno: 'http://localhost:3000/mensalidade' })
  const corpo = JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body))
  assert.deepEqual(pref, { id: 'pref', init_point: 'https://mp.teste/pref' })
  assert.deepEqual(['back_urls' in corpo, 'auto_return' in corpo], [false, false])
})
