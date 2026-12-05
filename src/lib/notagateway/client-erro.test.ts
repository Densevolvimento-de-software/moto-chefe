import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultarNfe, enviarNfe } from './client'
import { cfgDeTeste as cfg, responderComFetch as responder, restaurarFetch } from './fetch-de-teste'

afterEach(restaurarFetch)

// Corpo que ecoa o empresaId e o caminho: não pode chegar à tela do vendedor (#607).
const CORPO_COM_ID = 'empresa EMPRESA-SECRETA-456 não encontrada em /v2/empresas/EMPRESA-SECRETA-456/nf-e'

const erroDe = async (pedido: Promise<unknown>) => (await pedido.then(() => null, (e: Error) => e))?.message

test('NG recusa a nota com texto solto: a tela recebe só o status, sem o corpo nem o empresaId (#607)', async () => {
  responder(400, CORPO_COM_ID)
  assert.equal(await erroDe(enviarNfe(cfg, {})), 'Nota Gateway recusou a nota: HTTP 400')
})

test('NG recusa com a lista de mensagens da API: a mensagem de cada item segue para a tela', async () => {
  responder(422, JSON.stringify([{ codigo: 'X', mensagem: 'Campo cliente.cpf inválido' }]))
  assert.equal(await erroDe(enviarNfe(cfg, {})), 'Nota Gateway recusou a nota: Campo cliente.cpf inválido')
})

test('erro interno da NG: a tela recebe o status, sem o corpo', async () => {
  responder(500, CORPO_COM_ID)
  assert.equal(await erroDe(enviarNfe(cfg, {})), 'Nota Gateway com erro interno (500)')
})

test('consulta que a NG recusa com texto solto: a tela recebe o status, sem o corpo', async () => {
  responder(400, CORPO_COM_ID)
  assert.equal(await erroDe(consultarNfe(cfg, 'id-externo')), 'Falha ao consultar a nota: HTTP 400')
})

test('código da NG que a tela lê entra no texto; o empresaId do corpo não', async () => {
  responder(400, 'Código: GW7324\r\nDescrição: CFOP; empresa EMPRESA-SECRETA-456')
  const msg = await erroDe(enviarNfe(cfg, {}))
  assert.equal(msg, 'Nota Gateway recusou a nota: HTTP 400 (Código: GW7324)')
  assert.doesNotMatch(msg, /EMPRESA-SECRETA-456/)
})

test('código que a tela não lê não entra no texto', async () => {
  responder(400, 'Código: EMPRESA-SECRETA-456 em /v2/empresas/EMPRESA-SECRETA-456/nf-e')
  assert.equal(await erroDe(enviarNfe(cfg, {})), 'Nota Gateway recusou a nota: HTTP 400')
})
