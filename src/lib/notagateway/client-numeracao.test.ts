// Numeração da NF-e (série e próximo número) no cliente da Nota Gateway: a leitura que o cadastro da empresa traz, lida da mesma
// consulta do painel do CNPJ (PR11a), e a gravação dela, GET, troca de um ambiente, POST do objeto inteiro e releitura (PR11b, #628).
// Corpos sintéticos, no formato do exemplo da doc oficial (Consultar Empresa): `emissaoNFeProduto.ambienteProducao` e `ambienteHomologacao`.
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { cadastroDaEmpresaNaNg, gravarNumeracaoNaNg, type ConfigNotaGateway } from './client'
import { cfgDeTeste as cfg, responderComFetch as responder, responderEmSequencia, restaurarFetch } from './fetch-de-teste'
import { comDeployDeProducao } from '@/test/deploy-de-producao'

// Os testes de gravação decidem pelo ambiente do deploy: parte de um deploy que não é o de produção, e a produção é pedida por teste.
let vercelEnvAntes: string | undefined
beforeEach(() => { vercelEnvAntes = process.env.VERCEL_ENV; process.env.VERCEL_ENV = 'preview' })
afterEach(() => {
  restaurarFetch()
  if (vercelEnvAntes === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = vercelEnvAntes
})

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

// ─── Gravação (PR11b) ────────────────────────────────────────────────────────────────────────────────────────────────────────

const CNPJ = '11111111000191'
const cfgEmProducao: ConfigNotaGateway = { ...cfg, ambiente: 'Producao' }
const entrada = (serie: string, sequencialNFe: number, sequencialLoteNFe = 7) => ({ sequencialNFe, serieNFe: serie, sequencialLoteNFe })

/** A empresa como a NG a devolve: com campos que a doc não cita, para a gravação provar que os devolve todos. */
const empresaNaNg = (emissaoNFeProduto: unknown, extras: Record<string, unknown> = {}) => ({
  id: cfg.empresaId, cnpj: CNPJ, razaoSocial: 'Empresa Sintética Ltda', status: 'Habilitada', campoQueADocNaoCita: { a: [1, 2] }, emissaoNFeProduto, ...extras,
})
const respostaEmpresa = (emissao: unknown, extras?: Record<string, unknown>) => ({ status: 200, corpo: JSON.stringify(empresaNaNg(emissao, extras)) })

type Pedido = Parameters<typeof gravarNumeracaoNaNg>[1]
const pedido = (o: Partial<Pedido> = {}): Pedido => ({ cnpj: CNPJ, ambiente: 'Homologacao', serie: '2', proximoNumero: 10, esperado: { serie: '2', proximoNumero: 3 }, ...o })
const semBarreira = async () => null

test('A1: fora da produção, o pedido de produção é recusado sem nenhum fetch, mesmo com a credencial em homologação', async () => {
  const pedidos = responderEmSequencia([])
  const r = await gravarNumeracaoNaNg(cfg, pedido({ ambiente: 'Producao', serie: '1', proximoNumero: 40, esperado: { serie: '1', proximoNumero: 30 } }), semBarreira)
  assert.deepEqual(r, { tipo: 'barrada', barreira: { erro: 'A numeração de produção só é gravada no MOVA em produção.' } })
  assert.equal(pedidos.length, 0)
})

test('A2: fora da produção, a homologação de empresa que tem numeração de produção é recusada depois do GET e sem POST', async () => {
  const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: entrada('1', 30), ambienteHomologacao: entrada('2', 3) })])
  const r = await gravarNumeracaoNaNg(cfg, pedido(), semBarreira)
  assert.deepEqual(r, { tipo: 'barrada', barreira: { erro: 'Esta empresa tem numeração de produção. Fora da produção, o MOVA não grava a numeração dela.' } })
  assert.deepEqual(pedidos.map(p => p.init.method), ['GET'])
})

// A leitura da numeração de produção não pode falhar aberta: o que está lá e o MOVA não lê como numeração (formato novo da NG) conta como "tem".
const PRODUCAO_ILEGIVEL: [string, unknown][] = [
  ['série vazia', { sequencialNFe: 30, serieNFe: '' }],
  ['número em texto', { sequencialNFe: '30', serieNFe: '1' }],
  ['número zero', { sequencialNFe: 0, serieNFe: '1' }],
  ['objeto vazio', {}],
  ['formato que não é objeto', 'configurada'],
]
for (const [nome, producao] of PRODUCAO_ILEGIVEL) {
  test(`A2: fora da produção, produção com ${nome} (que o MOVA lê como "não configurada") também recusa a homologação`, async () => {
    const pedidos = responderEmSequencia([respostaEmpresa({ ambienteProducao: producao, ambienteHomologacao: entrada('2', 3) })])
    const r = await gravarNumeracaoNaNg(cfg, pedido(), semBarreira)
    assert.equal(r.tipo, 'barrada')
    assert.deepEqual(pedidos.map(p => p.init.method), ['GET'])
  })
}
