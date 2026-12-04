import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultarNfe, enviarNfe, NfeRecusada } from './client'
import { ErroDaNg } from './erro-da-ng'
import { cfgDeTeste as cfg, responderComFetch as responder, restaurarFetch } from './fetch-de-teste'

afterEach(restaurarFetch)

// Corpo que ecoa o empresaId e o caminho: quem administra vê como a dev mostra; o vendedor, só o status (#607).
const CORPO_COM_ID = 'empresa EMPRESA-SECRETA-456 não encontrada em /v2/empresas/EMPRESA-SECRETA-456/nf-e'

const erroDe = async (pedido: Promise<unknown>) => {
  try { await pedido } catch (e) { return e as ErroDaNg }
  return null
}

test('NG recusa a nota com texto solto: quem administra vê o corpo como na dev; o vendedor recebe só o status', async () => {
  responder(400, CORPO_COM_ID)
  const e = await erroDe(enviarNfe(cfg, {}))
  assert.ok(e instanceof NfeRecusada)
  assert.equal(e.message, `Nota Gateway recusou a nota: ${CORPO_COM_ID}`)
  assert.equal(e.paraVendedor, 'Nota Gateway recusou a nota: HTTP 400')
  assert.doesNotMatch(e.paraVendedor, /EMPRESA-SECRETA-456/)
})

test('NG recusa com a lista de mensagens da API: as duas formas trazem a mensagem de cada item', async () => {
  responder(422, JSON.stringify([{ codigo: 'X', mensagem: 'Campo cliente.cpf inválido' }]))
  const e = await erroDe(enviarNfe(cfg, {}))
  assert.equal(e?.message, 'Nota Gateway recusou a nota: Campo cliente.cpf inválido')
  assert.equal(e?.paraVendedor, 'Nota Gateway recusou a nota: Campo cliente.cpf inválido')
})

test('erro interno da NG: quem administra vê o corpo; o vendedor recebe o status', async () => {
  responder(500, CORPO_COM_ID)
  const e = await erroDe(enviarNfe(cfg, {}))
  assert.equal(e?.message, `Nota Gateway com erro interno (500): ${CORPO_COM_ID}`)
  assert.equal(e?.paraVendedor, 'Nota Gateway com erro interno (500)')
})

test('consulta que a NG recusa com texto solto: quem administra vê o corpo; o vendedor recebe o status', async () => {
  responder(400, CORPO_COM_ID)
  const e = await erroDe(consultarNfe(cfg, 'id-externo'))
  assert.equal(e?.message, `Falha ao consultar a nota: ${CORPO_COM_ID}`)
  assert.equal(e?.paraVendedor, 'Falha ao consultar a nota: HTTP 400')
})
