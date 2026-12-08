import test from 'node:test'
import assert from 'node:assert/strict'
import { decidirLeitura, mensagemDeErroSync, type EstadoGravado } from './sincronizar-loja'
import { ErroFabricaApi } from './cliente'

const lido = new Date('2026-12-01T10:00:00Z')
const gravado = (o: Partial<EstadoGravado> = {}): EstadoGravado =>
  ({ status: 'Aguardando Pagamento', anteriorAIntegracao: false, detalheLidoEm: lido, ...o })

test('linha de base: o que já chegou ou foi cancelado vira anterior e não lê o detalhe', () => {
  for (const s of ['Entregue', 'Retirado', 'Cancelado', 'cancelada']) {
    assert.deepEqual(decidirLeitura(null, s, true), { anteriorAIntegracao: true, lerDetalhe: false }, s)
  }
})

test('linha de base: documento em aberto entra normalmente e lê o detalhe', () => {
  assert.deepEqual(decidirLeitura(null, 'Aguardando Pagamento', true), { anteriorAIntegracao: false, lerDetalhe: true })
  assert.deepEqual(decidirLeitura(null, 'EM SEPARAÇÃO', true), { anteriorAIntegracao: false, lerDetalhe: true })
})

test('depois da linha de base: documento novo lê o detalhe, mesmo já entregue', () => {
  assert.deepEqual(decidirLeitura(null, 'Entregue', false), { anteriorAIntegracao: false, lerDetalhe: true })
})

test('documento em aberto, status igual e detalhe já lido: relê o detalhe', () => {
  assert.deepEqual(decidirLeitura(gravado(), 'Aguardando Pagamento', false), { anteriorAIntegracao: false, lerDetalhe: true })
})

test('documento que chegou ou foi cancelado, status igual e detalhe já lido: não relê', () => {
  for (const s of ['Entregue', 'Retirado', 'Cancelado', 'cancelada']) {
    assert.deepEqual(decidirLeitura(gravado({ status: s }), s, false), { anteriorAIntegracao: false, lerDetalhe: false }, s)
  }
})

test('documento que chegou, status igual mas detalhe nunca lido: lê', () => {
  assert.equal(decidirLeitura(gravado({ status: 'Entregue', detalheLidoEm: null }), 'Entregue', false).lerDetalhe, true)
})

test('status igual mas detalhe nunca lido: lê', () => {
  assert.equal(decidirLeitura(gravado({ detalheLidoEm: null }), 'Aguardando Pagamento', false).lerDetalhe, true)
})

test('status mudou: lê o detalhe e segue não anterior', () => {
  assert.deepEqual(decidirLeitura(gravado(), 'Retirado', false), { anteriorAIntegracao: false, lerDetalhe: true })
})

test('anterior continua anterior e nunca relê, mesmo com status novo ou detalhe nulo', () => {
  const ant = gravado({ status: 'Entregue', anteriorAIntegracao: true, detalheLidoEm: null })
  assert.deepEqual(decidirLeitura(ant, 'Entregue', false), { anteriorAIntegracao: true, lerDetalhe: false })
  assert.deepEqual(decidirLeitura(ant, 'Cancelado', false), { anteriorAIntegracao: true, lerDetalhe: false })
  assert.deepEqual(decidirLeitura(ant, 'Entregue', true), { anteriorAIntegracao: true, lerDetalhe: false })
})

test('repetir a linha de base não marca como anterior o que já estava gravado em aberto', () => {
  assert.deepEqual(decidirLeitura(gravado(), 'Entregue', true), { anteriorAIntegracao: false, lerDetalhe: true })
})

test('mensagem de erro: ErroFabricaApi passa a mensagem; qualquer outro erro vira o texto fixo', () => {
  assert.equal(mensagemDeErroSync(new ErroFabricaApi(404, 'Pedido não encontrado (404)')), 'Pedido não encontrado (404)')
  assert.equal(mensagemDeErroSync(new Error('connect ECONNREFUSED 10.0.0.1 chave=segredo')), 'Erro ao gravar a leitura da fábrica')
  assert.equal(mensagemDeErroSync('texto solto'), 'Erro ao gravar a leitura da fábrica')
})
