import { test } from 'node:test'
import assert from 'node:assert/strict'
import { criarPreferencia } from './cliente'

const ID = '0b0f6f1e-1111-4222-8333-944455556666'

// O acréscimo pode voltar a zero: sem o dia na chave, o link no valor base teria a mesma chave do 1º, já encerrado.
test('a chave de idempotência junta cobrança, valor e dia: o mesmo valor em outro dia muda a chave', async t => {
  process.env.MP_ACCESS_TOKEN = 'token-de-teste'
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ id: 'pref', init_point: 'https://mp.teste/pref' })))
  const pedido = { mensalidadeId: ID, titulo: 'Mensalidade', valor: 399, emailPagador: null, urlNotificacao: 'https://app.teste/aviso' }
  for (const dia of ['2026-12-15', '2026-12-28', '2026-12-28']) await criarPreferencia({ ...pedido, dia })
  assert.deepEqual(
    fetch.mock.calls.map(c => new Headers(c.arguments[1]?.headers).get('X-Idempotency-Key')),
    [`${ID}-399.00-2026-12-15`, `${ID}-399.00-2026-12-28`, `${ID}-399.00-2026-12-28`],
  )
})
