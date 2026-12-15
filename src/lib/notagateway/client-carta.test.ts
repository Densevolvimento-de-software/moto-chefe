// Leitura da carta e do emitente que o PDF da carta (#396) precisa: o que sai de cada resposta da NG.
// Corpos sintéticos, no formato do exemplo da doc oficial (Consultar Carta de Correção e Consultar Empresa).
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { consultarCartaCorrecao, dadosDaEmpresaNaNg } from './client'
import { cfgDeTeste as cfg, responderComFetch as responder, restaurarFetch } from './fetch-de-teste'

afterEach(restaurarFetch)

const CARTA = {
  id: 'correcao-1', ambienteEmissao: 'Homologacao', status: 'Autorizada', motivoStatus: null, numero: 2,
  correcao: 'Texto da correção', condicoesUso: 'Condições da NG.', nfe: { id: '9', chaveAcesso: 'CHAVE-DA-NG' },
  protocoloAutorizacao: '135260000000001', dataCriacao: '2026-11-30T19:09:00Z', dataUltimaAlteracao: '2026-11-30T19:09:54Z',
}

test('consultar carta devolve também as condições de uso, a chave da NF e a data de criação', async () => {
  responder(200, JSON.stringify(CARTA))
  assert.deepEqual(await consultarCartaCorrecao(cfg, 'correcao-1'), {
    status: 'Autorizada', motivoStatus: null, protocolo: '135260000000001',
    condicoesUso: 'Condições da NG.', chaveAcesso: 'CHAVE-DA-NG', dataCriacao: '2026-11-30T19:09:00Z',
  })
})

test('consultar carta sem os campos novos: vêm nulos, e o que já existia não muda', async () => {
  responder(200, JSON.stringify({ status: 'Processando' }))
  assert.deepEqual(await consultarCartaCorrecao(cfg, 'correcao-1'), {
    status: 'Processando', motivoStatus: null, protocolo: null, condicoesUso: null, chaveAcesso: null, dataCriacao: null,
  })
})

test('consultar empresa devolve a inscrição estadual junto do resto do cadastro', async () => {
  responder(200, JSON.stringify({
    cnpj: '11111111000191', razaoSocial: 'EMITENTE TESTE LTDA', inscricaoEstadual: ' 123456789 ', telefoneComercial: '3532220000',
    endereco: { logradouro: 'Rua Um', numero: '10', bairro: 'Centro', cep: '37550000', cidade: 'Pouso Alegre', uf: 'MG' },
  }))
  const e = await dadosDaEmpresaNaNg(cfg)
  assert.equal(e.inscricaoEstadual, '123456789')
  assert.equal(e.razaoSocial, 'EMITENTE TESTE LTDA')
})

test('consultar empresa sem inscrição estadual: nula', async () => {
  responder(200, JSON.stringify({ cnpj: '11111111000191', razaoSocial: 'EMITENTE TESTE LTDA' }))
  assert.equal((await dadosDaEmpresaNaNg(cfg)).inscricaoEstadual, null)
})

test('chave e condições de uso que não são texto contam como ausentes', async () => {
  responder(200, JSON.stringify({ status: 'Autorizada', condicoesUso: 42, nfe: { chaveAcesso: 12345 } }))
  const c = await consultarCartaCorrecao(cfg, 'correcao-1')
  assert.equal(c?.chaveAcesso, null)
  assert.equal(c?.condicoesUso, null)
})

test('consultar carta que a Nota Gateway ainda não conhece (400 com NFe0001): devolve nulo, sem erro', async () => {
  responder(400, JSON.stringify([{ codigo: 'NFe0001', mensagem: 'A Nota fiscal não foi encontrada. Por favor, verifique se o id foi informado corretamente' }]))
  assert.equal(await consultarCartaCorrecao(cfg, 'correcao-1'), null)
})

test('consultar carta com 404 sem o código NFe0001: erro com só o status, sem o empresaId que o corpo traz', async () => {
  responder(404, JSON.stringify({ caminho: `/v2/empresas/${cfg.empresaId}/nf-e/cartaCorrecao/correcao-1` }))
  await assert.rejects(consultarCartaCorrecao(cfg, 'correcao-1'), { message: 'Falha ao consultar a carta de correção: HTTP 404' })
})

test('consultar carta com 500 que traz NFe0001 no corpo: erro, não "carta que não existe"', async () => {
  responder(500, JSON.stringify([{ codigo: 'NFe0001', mensagem: 'A Nota fiscal não foi encontrada. Por favor, verifique se o id foi informado corretamente' }]))
  await assert.rejects(consultarCartaCorrecao(cfg, 'correcao-1'), /Falha ao consultar a carta de correção/)
})

test('consultar carta com 400 de outro código: erro com a mensagem da lista da Nota Gateway', async () => {
  responder(400, JSON.stringify([{ codigo: 'X1', mensagem: 'Nota inválida' }]))
  await assert.rejects(consultarCartaCorrecao(cfg, 'correcao-1'), { message: 'Falha ao consultar a carta de correção: Nota inválida' })
})
