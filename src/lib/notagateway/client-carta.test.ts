// Leitura da carta, do emitente que o PDF da carta (#396) precisa e do cadastro (CNPJ, situação e regime) que os salvares de credencial e de regra leem (#628): o que sai de cada resposta da NG e, no cadastro, o que acontece quando ela não responde.
// Corpos sintéticos, no formato do exemplo da doc oficial (Consultar Carta de Correção e Consultar Empresa).
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { cadastroDaEmpresaNaNg, consultarCartaCorrecao, dadosDaEmpresaNaNg, serieEUfDaEmpresaNaNg, ufDaEmpresa } from './client'
import { cfgDeTeste as cfg, pendurarFetch, responderComFetch as responder, restaurarFetch } from './fetch-de-teste'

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

test('consultar o cadastro faz uma GET só e devolve o CNPJ, a situação, os dados obrigatórios e o regime', async () => {
  const pedidos = responder(200, JSON.stringify({ cnpj: '11111111000191', status: 'EmAvaliacao', dadosObrigatoriosPreenchidos: false, optanteSimplesNacional: true }))
  assert.deepEqual(await cadastroDaEmpresaNaNg(cfg), {
    cnpj: '11111111000191', status: 'EmAvaliacao', dadosObrigatoriosPreenchidos: false, optanteSimplesNacional: true,
    numeracao: { Producao: null, Homologacao: null },
  })
  assert.equal(pedidos.length, 1)
  assert.equal(pedidos[0].url, 'https://api.notagateway.com.br/v2/empresas/EMPRESA-SECRETA-456')
  assert.equal(pedidos[0].init.method, 'GET')
})

test('cadastro só com o CNPJ: situação, dados obrigatórios e regime vêm nulos', async () => {
  responder(200, JSON.stringify({ cnpj: '11111111000191' }))
  assert.deepEqual(await cadastroDaEmpresaNaNg(cfg), {
    cnpj: '11111111000191', status: null, dadosObrigatoriosPreenchidos: null, optanteSimplesNacional: null,
    numeracao: { Producao: null, Homologacao: null },
  })
})

test('situação, dados obrigatórios e regime de outro tipo contam como ausentes', async () => {
  responder(200, JSON.stringify({ cnpj: '11111111000191', status: 1, dadosObrigatoriosPreenchidos: 'false', optanteSimplesNacional: 'true' }))
  assert.deepEqual(await cadastroDaEmpresaNaNg(cfg), {
    cnpj: '11111111000191', status: null, dadosObrigatoriosPreenchidos: null, optanteSimplesNacional: null,
    numeracao: { Producao: null, Homologacao: null },
  })
})

test('cadastro sem CNPJ na resposta: a leitura lança', async () => {
  responder(200, JSON.stringify({ status: 'Habilitada' }))
  await assert.rejects(cadastroDaEmpresaNaNg(cfg), /Consultar Empresa sem CNPJ na resposta/)
})

test('cadastro com erro HTTP: o erro leva só o status, sem o corpo nem o empresaId', async () => {
  responder(404, 'Rota /empresas/EMPRESA-SECRETA-456 nao encontrada')
  await assert.rejects(cadastroDaEmpresaNaNg(cfg), (e: Error) => e.message === 'Consultar Empresa respondeu HTTP 404')
})

test('cadastro sem resposta da NG: desiste no tempo limite com TimeoutError, sem ficar presa', { timeout: 2_000 }, async () => {
  pendurarFetch()
  await assert.rejects(cadastroDaEmpresaNaNg(cfg, 20), { name: 'TimeoutError' })
})

test('só a leitura do cadastro tem tempo limite: as da UF, da série e do emitente do DANFE (emissão, inutilização e carta) saem sem', async () => {
  const pedidos = responder(200, JSON.stringify({
    cnpj: '11111111000191', razaoSocial: 'EMITENTE TESTE LTDA', endereco: { uf: 'MG' }, emissaoNFeProduto: { ambienteHomologacao: { serieNFe: '9' } },
  }))
  await cadastroDaEmpresaNaNg(cfg)
  await ufDaEmpresa(cfg)
  await serieEUfDaEmpresaNaNg(cfg)
  await dadosDaEmpresaNaNg(cfg)
  assert.deepEqual(pedidos.map(p => p.init.signal instanceof AbortSignal), [true, false, false, false])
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
