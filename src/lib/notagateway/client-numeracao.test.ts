// Numeração da NF-e (série e próximo número) que o cadastro da empresa traz, lida da mesma consulta do painel do CNPJ (#628, PR11a).
// Corpos sintéticos, no formato do exemplo da doc oficial (Consultar Empresa): `emissaoNFeProduto.ambienteProducao` e `ambienteHomologacao`.
import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { cadastroDaEmpresaNaNg } from './client'
import { cfgDeTeste as cfg, responderComFetch as responder, restaurarFetch } from './fetch-de-teste'

afterEach(restaurarFetch)

const corpo = (emissaoNFeProduto: unknown) => JSON.stringify({ cnpj: '11111111000191', emissaoNFeProduto })

test('lê série e próximo número dos dois ambientes, com uma GET só', async () => {
  const pedidos = responder(200, corpo({
    ambienteProducao: { sequencialNFe: 25, serieNFe: '1', sequencialLoteNFe: 7 },
    ambienteHomologacao: { sequencialNFe: 3, serieNFe: '2', sequencialLoteNFe: 1 },
  }))
  assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao, {
    Producao: { serie: '1', proximoNumero: 25 },
    Homologacao: { serie: '2', proximoNumero: 3 },
  })
  assert.equal(pedidos.length, 1)
})

test('a série sai sem os espaços das pontas', async () => {
  responder(200, corpo({ ambienteProducao: { sequencialNFe: 5, serieNFe: ' 1 ' } }))
  assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao.Producao, { serie: '1', proximoNumero: 5 })
})

test('sem o bloco de emissão, ou com ele nulo, os dois ambientes vêm nulos', async () => {
  for (const emissao of [undefined, null]) {
    responder(200, corpo(emissao))
    assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao, { Producao: null, Homologacao: null })
  }
})

const NAO_CONFIGURADAS: [string, unknown][] = [
  ['ambiente ausente', {}],
  ['ambiente nulo', { ambienteProducao: null }],
  ['ambiente sem série nem número', { ambienteProducao: {} }],
  ['série vazia', { ambienteProducao: { sequencialNFe: 5, serieNFe: '' } }],
  ['série só com espaços', { ambienteProducao: { sequencialNFe: 5, serieNFe: '  ' } }],
  ['série que não é texto', { ambienteProducao: { sequencialNFe: 5, serieNFe: 1 } }],
  ['número zero', { ambienteProducao: { sequencialNFe: 0, serieNFe: '1' } }],
  ['número negativo', { ambienteProducao: { sequencialNFe: -3, serieNFe: '1' } }],
  ['número fracionário', { ambienteProducao: { sequencialNFe: 1.5, serieNFe: '1' } }],
  ['número em texto', { ambienteProducao: { sequencialNFe: '5', serieNFe: '1' } }],
  ['número nulo', { ambienteProducao: { sequencialNFe: null, serieNFe: '1' } }],
]

for (const [nome, emissao] of NAO_CONFIGURADAS) {
  test(`produção com ${nome} vem nula ("não configurada"), e a homologação segue lida`, async () => {
    responder(200, corpo({ ambienteHomologacao: { sequencialNFe: 9, serieNFe: '2' }, ...(emissao as object) }))
    assert.deepEqual((await cadastroDaEmpresaNaNg(cfg)).numeracao, { Producao: null, Homologacao: { serie: '2', proximoNumero: 9 } })
  })
}
