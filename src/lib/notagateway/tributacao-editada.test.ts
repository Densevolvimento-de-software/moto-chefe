import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TributacaoNota } from './tributacao'
import { aplicarEdicao, avisosDaTributacao, camposMudados, lerEdicao, ORIGENS } from './tributacao-editada'

// Dados fictícios.
const PADRAO: TributacaoNota = {
  naturezaOperacao: 'Venda de mercadoria',
  cfop: '5102',
  ncm: '87116000',
  cest: '2600100',
  origem: '0',
  cstIcms: '60',
  aliquotaIcms: null,
  cstPis: '01',
  aliquotaPis: '0.6500',
  cstCofins: '01',
  aliquotaCofins: '3.0000',
  cstIpi: '99',
  aliquotaIpi: '0',
  cstIbsCbs: '000',
  classTribIbsCbs: '000001',
  ibptFederal: null,
  ibptEstadual: null,
}

const COMPLETA = { naturezaOperacao: 'Venda de moto elétrica', cfop: '6102', ncm: '87116010', cest: '2600101', origem: '2' }

/** Pedido que devia recusar: a recusa é o resultado observado, com a frase e o campo. */
function recusa(entrada: unknown) {
  const r = lerEdicao(entrada)
  if (r.ok) assert.fail(`devia recusar: ${JSON.stringify(entrada)}`)
  return r
}

function aceita(entrada: unknown) {
  const r = lerEdicao(entrada)
  if (!r.ok) assert.fail(`devia aceitar, mas recusou: ${r.erro}`)
  return r.edicao
}

test('lerEdicao devolve só os 5 campos editáveis, normalizados, e ignora o resto do pedido', () => {
  const forjado = JSON.parse(
    `{"naturezaOperacao":"  Venda de moto elétrica ","cfop":"6102","ncm":"87116010","cest":"2600101","origem":"2",`
    + `"cstIcms":"41","aliquotaIcms":"99","grupoId":"outro-grupo","__proto__":{"cfop":"1102"}}`,
  )
  assert.deepEqual(aceita(forjado), COMPLETA)
})

test('lerEdicao lê só o que o próprio objeto traz: propriedade herdada do protótipo não vale', () => {
  const herdado = Object.create({ cfop: '6102', ncm: '87116010' })
  herdado.origem = '2'
  assert.deepEqual(aceita(herdado), { origem: '2' })
})

test('lerEdicao sem pedido de edição devolve edição vazia; o que não é objeto recusa', () => {
  assert.deepEqual(aceita(undefined), {})
  assert.deepEqual(aceita(null), {})
  assert.deepEqual(aceita({}), {})
  for (const lixo of ['6102', 7, true, ['cfop']]) {
    assert.equal(recusa(lixo).erro, 'Tributação da nota inválida', JSON.stringify(lixo))
  }
})

test('lerEdicao bloqueia, com a frase e o campo, o que a nota não pode levar', () => {
  const casos: { entrada: Record<string, unknown>; campo: string; erro: string }[] = [
    { entrada: { naturezaOperacao: '' }, campo: 'naturezaOperacao', erro: 'Informe a natureza da operação' },
    { entrada: { naturezaOperacao: '   ' }, campo: 'naturezaOperacao', erro: 'Informe a natureza da operação' },
    { entrada: { ncm: '8711600' }, campo: 'ncm', erro: 'NCM precisa ter 8 dígitos' },
    { entrada: { ncm: '871160001' }, campo: 'ncm', erro: 'NCM precisa ter 8 dígitos' },
    { entrada: { cest: '260010' }, campo: 'cest', erro: 'CEST precisa ter 7 dígitos (ou ficar vazio)' },
    { entrada: { cfop: '510' }, campo: 'cfop', erro: 'CFOP precisa ter 4 números' },
    { entrada: { cfop: '1102' }, campo: 'cfop', erro: 'O CFOP de venda começa com 5 ou 6' },
    { entrada: { cfop: '2102' }, campo: 'cfop', erro: 'O CFOP de venda começa com 5 ou 6' },
    { entrada: { cfop: '3102' }, campo: 'cfop', erro: 'O CFOP de venda começa com 5 ou 6' },
    { entrada: { cfop: '7102' }, campo: 'cfop', erro: 'O CFOP de venda começa com 5 ou 6' },
    { entrada: { origem: '9' }, campo: 'origem', erro: 'Origem fiscal inválida' },
    { entrada: { origem: '' }, campo: 'origem', erro: 'Origem fiscal inválida' },
    { entrada: { cfop: 6102 }, campo: 'cfop', erro: 'CFOP: valor inválido, preencha com texto' },
    { entrada: { ncm: null }, campo: 'ncm', erro: 'NCM: valor inválido, preencha com texto' },
  ]
  for (const { entrada, campo, erro } of casos) {
    const r = recusa(entrada)
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro, campo }, JSON.stringify(entrada))
  }
})

test('lerEdicao: um campo inválido recusa o pedido inteiro, sem aceitar o que veio certo junto', () => {
  assert.equal(recusa({ cfop: '6102', ncm: '123' }).campo, 'ncm')
})

test('lerEdicao aceita as bordas: CEST vazio, CFOP com ponto, NCM e CEST com máscara, as 9 origens', () => {
  assert.deepEqual(aceita({ cest: '' }), { cest: '' })
  assert.deepEqual(aceita({ cest: '  ' }), { cest: '' })
  assert.deepEqual(aceita({ cest: '26.001.01' }), { cest: '2600101' })
  assert.deepEqual(aceita({ cfop: '5.102' }), { cfop: '5102' })
  assert.deepEqual(aceita({ cfop: ' 6 102 ' }), { cfop: '6102' })
  assert.deepEqual(aceita({ ncm: '8711.60.00' }), { ncm: '87116000' })
  for (const origem of ['0', '1', '2', '3', '4', '5', '6', '7', '8']) assert.deepEqual(aceita({ origem }), { origem })
})

test('ORIGENS guarda as origens 0 a 8 da NF-e, na ordem, cada uma com o seu texto', () => {
  assert.deepEqual(ORIGENS.map(([valor]) => valor), ['0', '1', '2', '3', '4', '5', '6', '7', '8'])
  assert.ok(ORIGENS.every(([valor, texto]) => texto.startsWith(`${valor} `)))
})

test('aplicarEdicao troca só os campos editados e deixa o resto da tributação como está', () => {
  const nota = aplicarEdicao(PADRAO, { cfop: '6102', cest: '' })
  assert.deepEqual(nota, { ...PADRAO, cfop: '6102', cest: '' })
  assert.equal(nota.cstIcms, '60')
  assert.equal(PADRAO.cfop, '5102', 'a tributação padrão não é alterada')
})

test('aplicarEdicao sem edição devolve a tributação padrão igual', () => {
  assert.deepEqual(aplicarEdicao(PADRAO, {}), PADRAO)
})

test('camposMudados lista só o que difere do padrão, com o valor de antes e o de depois', () => {
  const mudados = camposMudados(PADRAO, { cfop: '6102', ncm: '87116000', cest: '' })
  assert.deepEqual(mudados, [
    { campo: 'cfop', de: '5102', para: '6102' },
    { campo: 'cest', de: '2600100', para: '' },
  ])
})

test('camposMudados: edição igual ao padrão, ou vazia, não conta como mudança', () => {
  const igual = { naturezaOperacao: PADRAO.naturezaOperacao, cfop: PADRAO.cfop, ncm: PADRAO.ncm, cest: PADRAO.cest, origem: PADRAO.origem }
  assert.deepEqual(camposMudados(PADRAO, igual), [])
  assert.deepEqual(camposMudados(PADRAO, {}), [])
})

test('avisosDaTributacao avisa CFOP 5 com comprador de outro estado e CFOP 6 com comprador do mesmo estado', () => {
  assert.equal(avisosDaTributacao({ cfop: '5102' }, true).length, 1)
  assert.equal(avisosDaTributacao({ cfop: '6102' }, false).length, 1)
})

test('avisosDaTributacao não avisa quando o CFOP combina com o destino', () => {
  assert.deepEqual(avisosDaTributacao({ cfop: '5102' }, false), [])
  assert.deepEqual(avisosDaTributacao({ cfop: '6102' }, true), [])
})
