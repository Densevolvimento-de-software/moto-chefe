import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisoDaSituacao, avisoDoRegime, regimeDoCodigo } from './avisos-cadastro'

const EM_AVALIACAO = 'A empresa está Em avaliação na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
const AGUARDANDO = 'A empresa está Aguardando avaliação na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
const DESABILITADA = 'A empresa está Desabilitada na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
const NAO_HABILITADA = 'A empresa não está habilitada na Nota Gateway. A emissão pode ser recusada até ela ser habilitada.'
const DADOS_FALTANDO = 'Faltam dados obrigatórios no cadastro da empresa na Nota Gateway. A emissão pode ser recusada até eles serem preenchidos.'
const REGIME_SIMPLES = 'A Nota Gateway diz que a empresa é do Simples Nacional, mas o ICMS da regra usa CST de 2 dígitos, e não CSOSN. A SEFAZ pode recusar a nota. Confira com o contador.'
const REGIME_NORMAL = 'A Nota Gateway diz que a empresa não é do Simples Nacional, mas o ICMS da regra usa CSOSN de 3 dígitos, e não CST. A SEFAZ pode recusar a nota. Confira com o contador.'

const situacao = (status: string | null, dadosObrigatoriosPreenchidos: boolean | null) => ({ status, dadosObrigatoriosPreenchidos })
const regra = (optanteSimplesNacional: boolean | null, cstIcmsInterno: string, cstIcmsInterestadual: string) => ({ optanteSimplesNacional, cstIcmsInterno, cstIcmsInterestadual })

test('situação Habilitada com dados completos não tem aviso', () => {
  assert.equal(avisoDaSituacao(situacao('Habilitada', true)), null)
})

test('situação EmAvaliacao: o aviso traz a frase de em avaliação', () => {
  assert.equal(avisoDaSituacao(situacao('EmAvaliacao', true)), EM_AVALIACAO)
})

test('situação AguardandoAvaliacao: o aviso traz a frase de aguardando avaliação', () => {
  assert.equal(avisoDaSituacao(situacao('AguardandoAvaliacao', true)), AGUARDANDO)
})

test('situação Desabilitada: o aviso traz a frase de desabilitada', () => {
  assert.equal(avisoDaSituacao(situacao('Desabilitada', true)), DESABILITADA)
})

test('situação fora da lista: o aviso é a frase genérica e não mostra o valor que a NG mandou', () => {
  const aviso = avisoDaSituacao(situacao('Suspensa', true))
  assert.equal(aviso, NAO_HABILITADA)
  assert.equal(aviso?.includes('Suspensa'), false)
})

test('status ausente, nulo ou vazio, com dados completos: não tem aviso', () => {
  assert.equal(avisoDaSituacao(situacao(null, true)), null)
  assert.equal(avisoDaSituacao(situacao('', true)), null)
})

test('dadosObrigatoriosPreenchidos falso com situação Habilitada: o aviso diz que faltam dados', () => {
  assert.equal(avisoDaSituacao(situacao('Habilitada', false)), DADOS_FALTANDO)
})

test('dadosObrigatoriosPreenchidos ausente (nulo) não tem aviso de dados', () => {
  assert.equal(avisoDaSituacao(situacao('Habilitada', null)), null)
})

test('situação em avaliação e dados faltando: um aviso só, com as duas frases na ordem', () => {
  assert.equal(avisoDaSituacao(situacao('EmAvaliacao', false)), `${EM_AVALIACAO} ${DADOS_FALTANDO}`)
})

test('regime: Simples Nacional com CST de 2 dígitos no ICMS interno avisa', () => {
  assert.equal(avisoDoRegime(regra(true, '60', '102')), REGIME_SIMPLES)
})

test('regime: Simples Nacional com CSOSN de 3 dígitos nos dois ICMS não tem aviso', () => {
  assert.equal(avisoDoRegime(regra(true, '102', '500')), null)
})

test('regime: sem Simples com CSOSN de 3 dígitos no ICMS interestadual avisa', () => {
  assert.equal(avisoDoRegime(regra(false, '00', '500')), REGIME_NORMAL)
})

test('regime: sem Simples com CST de 2 dígitos nos dois ICMS não tem aviso', () => {
  assert.equal(avisoDoRegime(regra(false, '00', '40')), null)
})

test('regime: um dos dois ICMS com o formato que diverge já basta para avisar', () => {
  assert.equal(avisoDoRegime(regra(true, '102', '40')), REGIME_SIMPLES)
})

test('regime: optante ausente não tem aviso, mesmo com CST de 2 dígitos', () => {
  assert.equal(avisoDoRegime(regra(null, '00', '00')), null)
})

test('regime: código que não tem 2 nem 3 dígitos não entra na conta', () => {
  assert.equal(avisoDoRegime(regra(true, '1', 'ABC0')), null)
  assert.equal(avisoDoRegime(regra(false, '0000', '')), null)
})

test('regimeDoCodigo: 2 dígitos é CST (regime normal), 3 é CSOSN (Simples) e outro formato não é nenhum', () => {
  for (const cst of ['00', '40', '41', '60', '20']) assert.equal(regimeDoCodigo(cst), 'normal', cst)
  for (const csosn of ['102', '103', '300', '400', '500']) assert.equal(regimeDoCodigo(csosn), 'simples', csosn)
  for (const outro of ['', '1', '0000', 'ABC', '1a', ' 00']) assert.equal(regimeDoCodigo(outro), null, JSON.stringify(outro))
})
