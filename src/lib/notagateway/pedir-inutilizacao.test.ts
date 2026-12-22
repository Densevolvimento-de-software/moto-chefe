// Pedido e consulta da inutilização na Nota Gateway (#504, #597): o que vai no POST e o que
// sai de cada resposta. Só as mensagens no formato documentado chegam a motivo, tela e log; o
// resto da resposta fica de fora, inclusive um 4xx que ecoe o caminho com o empresaId.
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { cancelarNfe, consultarInutilizacaoNaNg, InutilizacaoRecusada, NotaGatewayIndisponivel, pedirInutilizacao, serieEUfDaEmpresaNaNg, ufDaEmpresa } from './client'
import { cfgDeTeste as cfg, pendurarFetch, responderComFetch as responder, restaurarFetch } from './fetch-de-teste'

const pedido = { idExterno: 'nfe-31601-1-inut-1', serie: '1', numeroInicial: 974, numeroFinal: 974, justificativa: 'Venda cancelada apos a rejeicao' }
afterEach(restaurarFetch)

test('POST na rota documentada, com a faixa, o ambiente e a chave da empresa', async () => {
  const pedidos = responder(200)
  await pedirInutilizacao(cfg, pedido)
  assert.equal(pedidos.length, 1)
  const { url, init } = pedidos[0]
  assert.equal(url, 'https://api.notagateway.com.br/v2/empresas/EMPRESA-SECRETA-456/nf-e/inutilizacao')
  assert.equal(init.method, 'POST')
  assert.equal((init.headers as Record<string, string>).Authorization, 'Basic TOKEN-SECRETO-123')
  assert.deepEqual(JSON.parse(String(init.body)), {
    id: 'nfe-31601-1-inut-1', ambienteEmissao: 'Homologacao', serie: '1', numeroInicial: 974, numeroFinal: 974, justificativa: 'Venda cancelada apos a rejeicao',
  })
})

test('4xx com a lista no formato documentado: a recusa leva só as mensagens da lista', async () => {
  responder(400, JSON.stringify([{ codigo: 'GW002', mensagem: 'Payload invalido' }, { codigo: 'GW003', mensagem: 'Serie obrigatoria' }]))
  await assert.rejects(pedirInutilizacao(cfg, pedido), (e: Error) => {
    assert.ok(e instanceof InutilizacaoRecusada)
    assert.equal(e.message, 'Payload invalido; Serie obrigatoria')
    return true
  })
})

test('4xx fora da lista documentada: só o status, sem o corpo, o empresaId ou o token', async () => {
  responder(404, 'Rota /empresas/EMPRESA-SECRETA-456/nf-e/inutilizacao nao encontrada')
  await assert.rejects(pedirInutilizacao(cfg, pedido), (e: Error) => {
    assert.ok(e instanceof InutilizacaoRecusada)
    assert.equal(e.message, 'HTTP 404')
    return true
  })
})

test('5xx: indisponível só com o status, sem o corpo', async () => {
  responder(503, 'upstream EMPRESA-SECRETA-456 timeout')
  await assert.rejects(pedirInutilizacao(cfg, pedido), (e: Error) => {
    assert.ok(e instanceof NotaGatewayIndisponivel)
    assert.equal(e.status, 503)
    assert.equal(e.message, 'Nota Gateway com erro interno (503)')
    return true
  })
})

// A resposta real para um id que a NG não conhece (suporte da NG, 17/12/2026): 400 com NFe0001, igual à da carta de correção (#831).
const MENSAGEM_NAO_ENCONTRADA = 'A Nota fiscal não foi encontrada. Por favor, verifique se o id foi informado corretamente'
const NAO_ENCONTRADA = JSON.stringify([{ codigo: 'NFe0001', mensagem: MENSAGEM_NAO_ENCONTRADA }])

test('consulta: GET pelo id, com o resultado que a NG devolve', async () => {
  const pedidos = responder(200, JSON.stringify({ status: 'Autorizada', motivoStatus: null, protocoloAutorizacao: '135' }))
  assert.deepEqual(await consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1'), { status: 'Autorizada', motivoStatus: null, protocolo: '135' })
  assert.equal(pedidos[0].url, 'https://api.notagateway.com.br/v2/empresas/EMPRESA-SECRETA-456/nf-e/inutilizacao/nfe-31601-1-inut-1')
  assert.equal(pedidos[0].init.method, 'GET')
})

test('consultar inutilização que a Nota Gateway não conhece (400 com NFe0001): devolve nulo, sem erro', async () => {
  responder(400, NAO_ENCONTRADA)
  assert.equal(await consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1'), null)
})

test('consultar inutilização com 400 genérico da doc ou fora de formato: erro só com o status, sem o corpo nem o empresaId', async () => {
  for (const corpo of [
    JSON.stringify({ Message: 'The request is invalid.', caminho: '/v2/empresas/EMPRESA-SECRETA-456/nf-e/inutilizacao/nfe-31601-1-inut-1' }),
    'Rota /empresas/EMPRESA-SECRETA-456/nf-e/inutilizacao invalida',
  ]) {
    responder(400, corpo)
    await assert.rejects(consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1'), { message: 'Falha ao consultar a inutilização: HTTP 400' })
  }
})

test('consultar inutilização com 404 sem o código NFe0001: erro com só o status, e não "pedido que a NG não conhece"', async () => {
  for (const corpo of ['nao encontrada', JSON.stringify({ caminho: `/v2/empresas/${cfg.empresaId}/nf-e/inutilizacao/nfe-31601-1-inut-1` })]) {
    responder(404, corpo)
    await assert.rejects(consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1'), { message: 'Falha ao consultar a inutilização: HTTP 404' })
  }
})

test('consultar inutilização com 500 que traz NFe0001 no corpo: erro, não "pedido que a NG não conhece"', async () => {
  responder(500, NAO_ENCONTRADA)
  await assert.rejects(consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1'), /Falha ao consultar a inutilização/)
})

test('consultar inutilização com 400 de outro código: erro com a mensagem da lista da Nota Gateway', async () => {
  responder(400, JSON.stringify([{ codigo: 'X1', mensagem: 'Pedido inválido' }]))
  await assert.rejects(consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1'), { message: 'Falha ao consultar a inutilização: Pedido inválido' })
})

test('série e UF da empresa: GET em Consultar Empresa, série do ambiente da credencial', async () => {
  const empresa = { endereco: { uf: 'MG' }, emissaoNFeProduto: { ambienteProducao: { serieNFe: '2' }, ambienteHomologacao: { serieNFe: '9' } } }
  const pedidos = responder(200, JSON.stringify(empresa))
  assert.deepEqual(await serieEUfDaEmpresaNaNg(cfg), { serie: '9', uf: 'MG' })
  assert.equal(pedidos[0].url, 'https://api.notagateway.com.br/v2/empresas/EMPRESA-SECRETA-456')
  assert.equal(pedidos[0].init.method, 'GET')
})

test('série e UF da empresa: erro sem a série e erro HTTP não levam corpo, empresaId nem token', async () => {
  responder(200, JSON.stringify({ endereco: { uf: 'MG' } }))
  await assert.rejects(serieEUfDaEmpresaNaNg(cfg), (e: Error) => !/EMPRESA-SECRETA|TOKEN-SECRETO/.test(e.message) && /série/.test(e.message))
  responder(404, 'Rota /empresas/EMPRESA-SECRETA-456 nao encontrada')
  await assert.rejects(serieEUfDaEmpresaNaNg(cfg), (e: Error) => e.message === 'Consultar Empresa respondeu HTTP 404')
})

test('UF da empresa (venda): lê o endereço da mesma consulta e o erro HTTP não leva o corpo nem o empresaId', async () => {
  responder(200, JSON.stringify({ endereco: { uf: 'MG' } }))
  assert.equal(await ufDaEmpresa(cfg), 'MG')
  responder(404, 'Rota /empresas/EMPRESA-SECRETA-456 nao encontrada')
  await assert.rejects(ufDaEmpresa(cfg), (e: Error) => e.message === 'Consultar Empresa respondeu HTTP 404')
})

test('consulta sem resposta da NG: desiste no tempo limite com TimeoutError, sem ficar presa', { timeout: 2_000 }, async () => {
  pendurarFetch()
  await assert.rejects(consultarInutilizacaoNaNg(cfg, 'nfe-31601-1-inut-1', 20), { name: 'TimeoutError' })
})

test('o pedido (POST) e o cancelamento (DELETE) não têm tempo limite: sem resposta, não se sabe se a NG recebeu', async () => {
  const pedidos = responder(200)
  await pedirInutilizacao(cfg, pedido)
  await cancelarNfe(cfg, 'mova-31601-1')
  assert.deepEqual(pedidos.map(p => [p.init.method, p.init.signal]), [['POST', undefined], ['DELETE', undefined]])
})
