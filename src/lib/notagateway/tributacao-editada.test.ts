import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { TributacaoNota } from './tributacao'
import {
  aplicarEdicao, avisosDaTributacao, camposMudados, CAMPOS_EDITAVEIS, CODIGOS_ICMS, conferirIcms, ehCodigoIcms, lerEdicao, lerPercentual, ordenarCodigosIcms,
  ORIGENS, padraoEditavel,
} from './tributacao-editada'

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

test('lerEdicao devolve só os campos de produto editados, normalizados, e ignora o resto do pedido', () => {
  const forjado = JSON.parse(
    `{"naturezaOperacao":"  Venda de moto elétrica ","cfop":"6102","ncm":"87116010","cest":"2600101","origem":"2",`
    + `"aliquotaCbs":"9","grupoId":"outro-grupo","__proto__":{"cfop":"1102"}}`,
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

// Cenários 1 e 2 da Fase 0: o código e a alíquota do ICMS entram na lista de campos editáveis.
test('lerEdicao aceita os 9 códigos do ICMS da lista', () => {
  for (const cstIcms of ['00', '40', '41', '60', '102', '103', '300', '400', '500']) assert.deepEqual(aceita({ cstIcms }), { cstIcms })
})

test('lerEdicao recusa código do ICMS fora da lista, com a frase e o campo', () => {
  for (const cstIcms of ['20', '10', '101', 'abc', '', '0', '000']) {
    const r = recusa({ cstIcms })
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro: 'Código do ICMS inválido: escolha um da lista', campo: 'cstIcms' }, cstIcms)
  }
})

test('lerEdicao lê a alíquota do ICMS como percentual de 0 a 100, gravado com ponto', () => {
  const casos: [string, string][] = [['', ''], ['0', '0'], ['100', '100'], ['12,5', '12.5'], [' 7 ', '7'], ['4.00', '4'], ['18', '18']]
  for (const [digitado, lido] of casos) assert.deepEqual(aceita({ aliquotaIcms: digitado }), { aliquotaIcms: lido }, JSON.stringify(digitado))
})

test('lerEdicao recusa alíquota do ICMS fora de 0 a 100, ilegível ou que não é texto', () => {
  for (const aliquotaIcms of ['-1', '100,01', '101', 'x', '12%']) {
    const r = recusa({ aliquotaIcms })
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro: 'Alíquota do ICMS precisa ser um número de 0 a 100', campo: 'aliquotaIcms' }, aliquotaIcms)
  }
  const numero = recusa({ aliquotaIcms: 12 })
  assert.deepEqual({ erro: numero.erro, campo: numero.campo }, { erro: 'Alíquota do ICMS: valor inválido, preencha com texto', campo: 'aliquotaIcms' })
})

test('lerPercentual: vazio passa, de 0 a 100 vira texto com ponto e o resto recusa com o nome dado', () => {
  assert.deepEqual(lerPercentual(''), { ok: true, valor: '' })
  assert.deepEqual(lerPercentual('   '), { ok: true, valor: '' })
  assert.deepEqual(lerPercentual('12,5'), { ok: true, valor: '12.5' })
  assert.deepEqual(lerPercentual('0,0'), { ok: true, valor: '0' })
  assert.deepEqual(lerPercentual('101', 'Alíquota do IPI'), { ok: false, erro: 'Alíquota do IPI precisa ser um número de 0 a 100' })
  assert.deepEqual(lerPercentual('x'), { ok: false, erro: 'O percentual precisa ser um número de 0 a 100' })
})

test('lerPercentual: o texto que devolve, relido, dá o mesmo resultado (a tela confere e o servidor lê de novo)', () => {
  for (const digitado of ['1,234', '12,345', '99,999', '5,001', '0,123', '12,5', '12', '0', '100', '1,2345', '0,00001']) {
    const primeira = lerPercentual(digitado)
    if (!primeira.ok) assert.fail(`devia aceitar: ${digitado}`)
    assert.deepEqual(lerPercentual(primeira.valor), primeira, digitado)
  }
})

test('lerEdicao: a alíquota que a conferência da tela aceita, o servidor aceita igual ao ler o que a tela enviou', () => {
  for (const aliquotaIcms of ['1,234', '12,345', '99,999']) {
    const enviada = aceita({ aliquotaIcms })
    assert.deepEqual(aceita(enviada), enviada, aliquotaIcms)
  }
})

test('lerPercentual: em 0 a 100 não há milhar, então ponto sozinho é decimal; ponto e vírgula juntos seguem o padrão brasileiro', () => {
  assert.deepEqual(lerPercentual('1.234'), { ok: true, valor: '1.234' })
  assert.deepEqual(lerPercentual('12.5'), { ok: true, valor: '12.5' })
  assert.deepEqual(lerPercentual('0.020'), { ok: true, valor: '0.02' })
  for (const fora of ['1.234,5', '1.234.567', '123.456', '100,5', '-1.234']) {
    assert.equal(lerPercentual(fora).ok, false, fora)
  }
})

test('lerPercentual recusa o valor que só caberia em expoente: "0,0000001" viraria "1e-7", que ninguém relê', () => {
  assert.deepEqual(lerPercentual('0,0000001'), { ok: false, erro: 'O percentual precisa ser um número de 0 a 100' })
  assert.deepEqual(lerPercentual('0,000001'), { ok: true, valor: '0.000001' })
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

test('aplicarEdicao leva o código e a alíquota do ICMS; alíquota vazia é "sem alíquota"', () => {
  assert.deepEqual(aplicarEdicao(PADRAO, { cstIcms: '40', aliquotaIcms: '' }), { ...PADRAO, cstIcms: '40', aliquotaIcms: '' })
  assert.equal(aplicarEdicao(PADRAO, { aliquotaIcms: '18' }).aliquotaIcms, '18')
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

// Cenário 6 da Fase 0: a alíquota do padrão pode ser nula e "4.00" é o mesmo valor que "4".
test('camposMudados: alíquota nula no padrão equivale a vazio, e "4.00" equivale a "4"', () => {
  assert.deepEqual(camposMudados(PADRAO, { aliquotaIcms: '' }), [])
  assert.deepEqual(camposMudados({ ...PADRAO, aliquotaIcms: '4.00' }, { aliquotaIcms: '4' }), [])
  assert.deepEqual(camposMudados({ ...PADRAO, aliquotaIcms: '4.00' }, { aliquotaIcms: '4.0' }), [])
})

test('camposMudados: vazio não é 0, e a mudança do ICMS traz o de e o para', () => {
  assert.deepEqual(camposMudados(PADRAO, { aliquotaIcms: '0' }), [{ campo: 'aliquotaIcms', de: '', para: '0' }])
  assert.deepEqual(camposMudados({ ...PADRAO, aliquotaIcms: '4.00' }, { aliquotaIcms: '' }), [{ campo: 'aliquotaIcms', de: '4.00', para: '' }])
  assert.deepEqual(camposMudados(PADRAO, { cstIcms: '40', aliquotaIcms: '18' }), [
    { campo: 'cstIcms', de: '60', para: '40' },
    { campo: 'aliquotaIcms', de: '', para: '18' },
  ])
  assert.deepEqual(camposMudados(PADRAO, { cstIcms: '60' }), [])
})

test('padraoEditavel monta o padrão pela lista de campos editáveis, com o campo nulo vazio', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(Object.keys(padrao), [...CAMPOS_EDITAVEIS])
  assert.equal(padrao.cstIcms, '60')
  assert.equal(padrao.aliquotaIcms, '')
  assert.equal(padraoEditavel({ ...PADRAO, aliquotaIcms: '4.00' }).aliquotaIcms, '4.00')
})

// Cenários 3 a 5 da Fase 0: a regra que o campo a campo do `lerEdicao` não enxerga.
const INTERNA_00 = { cstIcms: '00', aliquotaIcms: '' }
const INTERESTADUAL_00 = { cstIcms: '00', aliquotaIcms: '12.00' }
const SEM_DIFAL = { exigeDifal: false }
const COM_DIFAL = { exigeDifal: true }
const FRASE_PEDE = 'Informe a alíquota do ICMS: o CST 00 pede.'
const FRASE_DIFAL = 'Informe a alíquota do ICMS: a venda leva DIFAL.'

test('conferirIcms sem edição de ICMS devolve a edição igual, mesmo com CST 00 sem alíquota ou com DIFAL', () => {
  assert.deepEqual(conferirIcms(INTERNA_00, {}, SEM_DIFAL), { ok: true, edicao: {} })
  assert.deepEqual(conferirIcms(INTERNA_00, { cfop: '5102', ncm: '87116000' }, SEM_DIFAL), { ok: true, edicao: { cfop: '5102', ncm: '87116000' } })
  assert.deepEqual(conferirIcms(INTERNA_00, { cfop: '6102' }, COM_DIFAL), { ok: true, edicao: { cfop: '6102' } })
})

test('conferirIcms bloqueia, com a frase e o campo, o CST 00 editado sem alíquota', () => {
  const erro = { ok: false, erro: FRASE_PEDE, campo: 'aliquotaIcms' }
  assert.deepEqual(conferirIcms({ cstIcms: '60', aliquotaIcms: '' }, { cstIcms: '00' }, SEM_DIFAL), erro)
  assert.deepEqual(conferirIcms(INTERESTADUAL_00, { aliquotaIcms: '' }, SEM_DIFAL), erro)
  assert.deepEqual(conferirIcms(INTERNA_00, { cstIcms: '00', aliquotaIcms: '' }, SEM_DIFAL), erro)
})

test('conferirIcms bloqueia, com a frase e o campo, a venda com DIFAL que fica sem alíquota', () => {
  const erro = { ok: false, erro: FRASE_DIFAL, campo: 'aliquotaIcms' }
  assert.deepEqual(conferirIcms({ cstIcms: '60', aliquotaIcms: '12.00' }, { aliquotaIcms: '' }, COM_DIFAL), erro)
  assert.deepEqual(conferirIcms({ cstIcms: '60', aliquotaIcms: '' }, { cstIcms: '40' }, COM_DIFAL), erro)
})

test('conferirIcms: código que não pede alíquota, sem DIFAL, passa a levar a alíquota vazia na edição', () => {
  assert.deepEqual(conferirIcms(INTERESTADUAL_00, { cstIcms: '60' }, SEM_DIFAL), { ok: true, edicao: { cstIcms: '60', aliquotaIcms: '' } })
  assert.deepEqual(conferirIcms(INTERESTADUAL_00, { cstIcms: '102', aliquotaIcms: '7' }, SEM_DIFAL), { ok: true, edicao: { cstIcms: '102', aliquotaIcms: '' } })
  assert.deepEqual(conferirIcms({ cstIcms: '60', aliquotaIcms: '12.00' }, { aliquotaIcms: '7' }, SEM_DIFAL), { ok: true, edicao: { aliquotaIcms: '' } })
})

test('conferirIcms deixa a alíquota quando o código a pede ou a venda leva DIFAL, e não mexe na edição recebida', () => {
  assert.deepEqual(conferirIcms(INTERNA_00, { cstIcms: '00', aliquotaIcms: '18' }, SEM_DIFAL), { ok: true, edicao: { cstIcms: '00', aliquotaIcms: '18' } })
  assert.deepEqual(conferirIcms(INTERESTADUAL_00, { cstIcms: '40' }, COM_DIFAL), { ok: true, edicao: { cstIcms: '40' } })
  assert.deepEqual(conferirIcms(INTERESTADUAL_00, { cstIcms: '40', aliquotaIcms: '7' }, COM_DIFAL), { ok: true, edicao: { cstIcms: '40', aliquotaIcms: '7' } })
  // Código da regra fora da lista, sem editar o código: a alíquota editada vai como digitada.
  assert.deepEqual(conferirIcms({ cstIcms: '20', aliquotaIcms: '' }, { aliquotaIcms: '7' }, SEM_DIFAL), { ok: true, edicao: { aliquotaIcms: '7' } })
  const recebida = { cstIcms: '60' }
  conferirIcms(INTERESTADUAL_00, recebida, SEM_DIFAL)
  assert.deepEqual(recebida, { cstIcms: '60' })
})

// Tributação de uma nota que não gera aviso nenhum: interna, CST 00 com alíquota.
const SEM_AVISO = { cfop: '5102', cstIcms: '00', aliquotaIcms: '18', origem: '0' }
const CONTEXTO = { interestadual: false, regime: null, icmsEditado: false } as const

test('avisosDaTributacao avisa CFOP 5 com comprador de outro estado e CFOP 6 com comprador do mesmo estado', () => {
  assert.equal(avisosDaTributacao({ ...SEM_AVISO, cfop: '5102' }, { ...CONTEXTO, interestadual: true }).length, 1)
  assert.equal(avisosDaTributacao({ ...SEM_AVISO, cfop: '6102' }, { ...CONTEXTO, interestadual: false }).length, 1)
})

test('avisosDaTributacao não avisa quando o CFOP combina com o destino', () => {
  assert.deepEqual(avisosDaTributacao({ ...SEM_AVISO, cfop: '5102' }, { ...CONTEXTO, interestadual: false }), [])
  assert.deepEqual(avisosDaTributacao({ ...SEM_AVISO, cfop: '6102', aliquotaIcms: '4' }, { ...CONTEXTO, interestadual: true }), [])
})

test('avisosDaTributacao avisa o código do ICMS de outro regime e só quando o regime é conhecido', () => {
  const nota = (cstIcms: string) => ({ ...SEM_AVISO, cstIcms })
  const avisa = (cstIcms: string, regime: 'simples' | 'normal' | null) => avisosDaTributacao(nota(cstIcms), { ...CONTEXTO, regime })
  assert.match(avisa('00', 'simples').join(), /Simples Nacional.*CST/)
  assert.match(avisa('102', 'normal').join(), /não é do Simples Nacional.*CSOSN/)
  assert.equal(avisa('00', 'simples').length, 1)
  assert.equal(avisa('102', 'normal').length, 1)
  // Regime igual, ou a NG não disse qual é: nenhum aviso de regime.
  assert.deepEqual(avisa('102', 'simples'), [])
  assert.deepEqual(avisa('00', 'normal'), [])
  assert.deepEqual(avisa('00', null), [])
  assert.deepEqual(avisa('102', null), [])
  // Código fora do formato de CST ou de CSOSN não se sabe de que regime é.
  assert.deepEqual(avisa('1', 'simples'), [])
})

test('avisosDaTributacao avisa alíquota acima de 4% na interestadual com origem 1, 2, 3 ou 8, só em CST de ICMS destacado', () => {
  const nota = (origem: string, aliquotaIcms: string, cstIcms = '00') => ({ ...SEM_AVISO, cfop: '6102', cstIcms, aliquotaIcms, origem })
  const interestadual = { ...CONTEXTO, interestadual: true }
  for (const origem of ['1', '2', '3', '8']) {
    const avisos = avisosDaTributacao(nota(origem, '12'), interestadual)
    assert.equal(avisos.length, 1, `origem ${origem}`)
    assert.match(avisos[0], /4%/)
  }
  // Até 4% (inclusive, com o texto da regra "4.00"), outras origens, venda dentro do estado e código sem ICMS destacado não avisam.
  assert.deepEqual(avisosDaTributacao(nota('2', '4'), interestadual), [])
  assert.deepEqual(avisosDaTributacao(nota('2', '4.00'), interestadual), [])
  assert.deepEqual(avisosDaTributacao(nota('0', '12'), interestadual), [])
  assert.deepEqual(avisosDaTributacao(nota('5', '12'), interestadual), [])
  assert.deepEqual(avisosDaTributacao({ ...nota('2', '12'), cfop: '5102' }, { ...CONTEXTO, interestadual: false }), [])
  assert.deepEqual(avisosDaTributacao(nota('2', '12', '102'), interestadual), [])
  assert.deepEqual(avisosDaTributacao(nota('2', '12', '60'), interestadual), [])
})

test('avisosDaTributacao avisa CST 00 sem alíquota só quando o ICMS não foi editado ("sai como hoje")', () => {
  const nota = (aliquotaIcms: string | null, cstIcms = '00') => ({ ...SEM_AVISO, cstIcms, aliquotaIcms })
  for (const sem of [null, '']) {
    const avisos = avisosDaTributacao(nota(sem), CONTEXTO)
    assert.equal(avisos.length, 1, `alíquota ${JSON.stringify(sem)}`)
    assert.match(avisos[0], /sem ICMS destacado/)
    assert.deepEqual(avisosDaTributacao(nota(sem), { ...CONTEXTO, icmsEditado: true }), [])
  }
  assert.deepEqual(avisosDaTributacao(nota('0'), CONTEXTO), [], 'alíquota 0 é uma alíquota')
  assert.deepEqual(avisosDaTributacao(nota(null, '60'), CONTEXTO), [], 'outro código não pede alíquota')
})

// Cenário 8 da Fase 0: os 9 códigos do ICMS e a ordem por regime.
test('CODIGOS_ICMS tem os 9 códigos da lista e só o CST 00 pede alíquota', () => {
  assert.deepEqual(CODIGOS_ICMS.map(c => c.codigo), ['00', '40', '41', '60', '102', '103', '300', '400', '500'])
  assert.deepEqual(CODIGOS_ICMS.filter(c => c.pedeAliquota).map(c => c.codigo), ['00'])
  assert.ok(CODIGOS_ICMS.every(c => c.nome.trim()), 'todo código tem o significado para a tela')
})

test('ehCodigoIcms aceita só os 9 códigos da lista, em texto exato', () => {
  assert.ok(CODIGOS_ICMS.every(c => ehCodigoIcms(c.codigo)))
  for (const fora of ['', '0', '10', '61', ' 00', '00 ', '101', 0, null, undefined]) assert.equal(ehCodigoIcms(fora), false, JSON.stringify(fora))
})

test('ordenarCodigosIcms põe os códigos do regime da empresa primeiro, sem perder nenhum', () => {
  const codigos = (regime: 'simples' | 'normal' | null) => ordenarCodigosIcms(regime).map(c => c.codigo)
  assert.deepEqual(codigos('simples'), ['102', '103', '300', '400', '500', '00', '40', '41', '60'])
  assert.deepEqual(codigos('normal'), ['00', '40', '41', '60', '102', '103', '300', '400', '500'])
  assert.deepEqual(codigos(null), ['00', '40', '41', '60', '102', '103', '300', '400', '500'])
})
