import { test } from 'node:test'
import assert from 'node:assert/strict'
import { REGRA_EM_BRANCO, tributacaoPorDestino, type TributacaoNota } from './tributacao'
import {
  aliquotaAoTrocarCodigo, aplicarEdicao, avisosDaTributacao, camposMudados, CAMPOS_EDITAVEIS, CODIGOS_ICMS, CODIGOS_IPI, CODIGOS_PIS_COFINS, conferirEdicaoDaNota, conferirIcms,
  conferirIbsCbs, conferirTributosComCodigo, edicaoParaGuardar, ehCodigoIcms, faltasDaNotaSemRegra, lerEdicao, lerPercentual, ordenarCodigosIcms, ORIGENS, padraoEditavel, percentualParaDigitar, usoDaAliquota, valorParaTela,
} from './tributacao-editada'
import { FRASE_CLASSIFICACAO_IBSCBS_FORMATO } from './ibscbs'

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
    { entrada: { naturezaOperacao: 'x'.repeat(61) }, campo: 'naturezaOperacao', erro: 'A natureza da operação aceita no máximo 60 caracteres.' },
    { entrada: { naturezaOperacao: `${'x'.repeat(60)} · homologação` }, campo: 'naturezaOperacao', erro: 'A natureza da operação aceita no máximo 60 caracteres.' },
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

test('lerEdicao: a natureza da operação vai até 60 caracteres, contados depois de tirar os espaços das pontas (B04 natOp do MOC 7.0)', () => {
  assert.deepEqual(aceita({ naturezaOperacao: 'x'.repeat(60) }), { naturezaOperacao: 'x'.repeat(60) })
  assert.deepEqual(aceita({ naturezaOperacao: `  ${'x'.repeat(60)}  ` }), { naturezaOperacao: 'x'.repeat(60) })
  // Acento conta como 1 caractere, como no XML.
  assert.deepEqual(aceita({ naturezaOperacao: 'ã'.repeat(60) }), { naturezaOperacao: 'ã'.repeat(60) })
  assert.equal(recusa({ naturezaOperacao: 'ã'.repeat(61) }).campo, 'naturezaOperacao')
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
const SEM_AVISO = {
  cfop: '5102', cstIcms: '00', aliquotaIcms: '18', origem: '0',
  cstPis: '01', aliquotaPis: '0.65', cstCofins: '01', aliquotaCofins: '3', cstIpi: '99', aliquotaIpi: '0',
}
const CONTEXTO = { interestadual: false, regime: null, icmsEditado: false } as const

/** Os avisos de todos os campos, na ordem da lista de campos: o que a nota inteira avisa. */
const todosOsAvisos = (t: Parameters<typeof avisosDaTributacao>[0], ctx: Parameters<typeof avisosDaTributacao>[1]) =>
  CAMPOS_EDITAVEIS.flatMap(campo => avisosDaTributacao(t, ctx)[campo] ?? [])

test('avisosDaTributacao avisa CFOP 5 com comprador de outro estado e CFOP 6 com comprador do mesmo estado, com o que a #850 mostrou', () => {
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cfop: '5102' }, { ...CONTEXTO, interestadual: true }), [
    'CFOP 5 é de operação dentro do estado, mas o comprador é de outro estado. A nota sai como operação interna e o DIFAL não entra nela. Confira com o contador.',
  ])
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cfop: '6102' }, { ...CONTEXTO, interestadual: false }), [
    'CFOP 6 é de operação para outro estado, mas o comprador é do mesmo estado. A SEFAZ recusa a nota.',
  ])
})

test('avisosDaTributacao não avisa quando o CFOP combina com o destino', () => {
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cfop: '5102' }, { ...CONTEXTO, interestadual: false }), [])
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cfop: '6102', aliquotaIcms: '4' }, { ...CONTEXTO, interestadual: true }), [])
})

test('avisosDaTributacao avisa o código do ICMS de outro regime e só quando o regime é conhecido', () => {
  const nota = (cstIcms: string) => ({ ...SEM_AVISO, cstIcms })
  const avisa = (cstIcms: string, regime: 'simples' | 'normal' | null) => todosOsAvisos(nota(cstIcms), { ...CONTEXTO, regime })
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
    const avisos = todosOsAvisos(nota(origem, '12'), interestadual)
    assert.equal(avisos.length, 1, `origem ${origem}`)
    assert.match(avisos[0], /4%/)
  }
  // Até 4% (inclusive, com o texto da regra "4.00"), outras origens, venda dentro do estado e código sem ICMS destacado não avisam.
  assert.deepEqual(todosOsAvisos(nota('2', '4'), interestadual), [])
  assert.deepEqual(todosOsAvisos(nota('2', '4.00'), interestadual), [])
  assert.deepEqual(todosOsAvisos(nota('0', '12'), interestadual), [])
  assert.deepEqual(todosOsAvisos(nota('5', '12'), interestadual), [])
  assert.deepEqual(todosOsAvisos({ ...nota('2', '12'), cfop: '5102' }, { ...CONTEXTO, interestadual: false }), [])
  assert.deepEqual(todosOsAvisos(nota('2', '12', '102'), interestadual), [])
  assert.deepEqual(todosOsAvisos(nota('2', '12', '60'), interestadual), [])
})

test('avisosDaTributacao avisa CST 00 sem alíquota só quando o ICMS não foi editado ("sai como hoje")', () => {
  const nota = (aliquotaIcms: string | null, cstIcms = '00') => ({ ...SEM_AVISO, cstIcms, aliquotaIcms })
  for (const sem of [null, '']) {
    const avisos = todosOsAvisos(nota(sem), CONTEXTO)
    assert.equal(avisos.length, 1, `alíquota ${JSON.stringify(sem)}`)
    assert.match(avisos[0], /sem ICMS destacado/)
    assert.deepEqual(todosOsAvisos(nota(sem), { ...CONTEXTO, icmsEditado: true }), [])
  }
  assert.deepEqual(todosOsAvisos(nota('0'), CONTEXTO), [], 'alíquota 0 é uma alíquota')
  assert.deepEqual(todosOsAvisos(nota(null, '60'), CONTEXTO), [], 'outro código não pede alíquota')
})

test('avisosDaTributacao põe cada aviso no campo que o gerou: CFOP no CFOP, regime no código, 4% e CST 00 sem alíquota na alíquota', () => {
  const interestadual = { ...CONTEXTO, interestadual: true, regime: 'simples' } as const
  const t = { ...SEM_AVISO, cfop: '5102', cstIcms: '00', aliquotaIcms: '12', origem: '2' }
  const avisos = avisosDaTributacao(t, interestadual)
  assert.match((avisos.cfop ?? []).join(), /CFOP 5/)
  assert.match((avisos.cstIcms ?? []).join(), /Simples Nacional.*CST/)
  assert.match((avisos.aliquotaIcms ?? []).join(), /4%/)
  assert.equal(avisos.ncm, undefined, 'campo sem aviso não aparece')
  assert.match((avisosDaTributacao({ ...SEM_AVISO, cstIcms: '00', aliquotaIcms: null }, CONTEXTO).aliquotaIcms ?? []).join(), /sem ICMS destacado/)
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

// #844 PR1: PIS, COFINS, IPI e IBPT entram na lista de campos editáveis.
test('lerEdicao lê código e alíquota de PIS, COFINS e IPI e o IBPT, normalizados, e ignora o resto do pedido', () => {
  const pedido = {
    cstPis: '01', aliquotaPis: '1,65', cstCofins: '02', aliquotaCofins: '7,6', cstIpi: '50', aliquotaIpi: ' 5 ',
    ibptFederal: '13,45', ibptEstadual: '18', aliquotaCbs: '9', aliquotaIbs: '1',
  }
  assert.deepEqual(aceita(pedido), {
    cstPis: '01', aliquotaPis: '1.65', cstCofins: '02', aliquotaCofins: '7.6', cstIpi: '50', aliquotaIpi: '5', ibptFederal: '13.45', ibptEstadual: '18',
  })
})

test('lerEdicao aceita os campos novos vazios, e o código de IPI vazio é "Sem IPI"', () => {
  assert.deepEqual(aceita({ ibptFederal: '', ibptEstadual: '  ', aliquotaIpi: '' }), { ibptFederal: '', ibptEstadual: '', aliquotaIpi: '' })
  assert.deepEqual(aceita({ cstIpi: '' }), { cstIpi: '' })
})

test('lerEdicao bloqueia, com a frase e o campo, o código de IPI que a nota não pode levar', () => {
  const casos: { entrada: Record<string, unknown>; erro: string }[] = [
    { entrada: { cstIpi: '52' }, erro: 'CST do IPI fora da lista' },
    { entrada: { cstIpi: '49' }, erro: 'CST do IPI fora da lista' },
    { entrada: { cstIpi: '5' }, erro: 'CST do IPI fora da lista' },
    { entrada: { cstIpi: 50 }, erro: 'CST do IPI: valor inválido, preencha com texto' },
  ]
  for (const { entrada, erro } of casos) {
    const r = recusa(entrada)
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro, campo: 'cstIpi' }, JSON.stringify(entrada))
  }
})

test('lerEdicao aceita os 10 códigos de PIS e de COFINS da lista, e recusa o vazio e os de fora', () => {
  for (const codigo of ['01', '02', '04', '05', '06', '07', '08', '09', '49', '99']) {
    assert.deepEqual(aceita({ cstPis: codigo, cstCofins: codigo }), { cstPis: codigo, cstCofins: codigo })
  }
  const frases: [string, string, string][] = [['cstPis', 'PIS', 'o'], ['cstCofins', 'COFINS', 'a']]
  for (const [campo, nome, artigo] of frases) {
    const vazio = recusa({ [campo]: '' })
    assert.deepEqual({ erro: vazio.erro, campo: vazio.campo }, { erro: `Informe o CST d${artigo} ${nome}`, campo }, `${campo} vazio`)
    for (const fora of ['03', '50', '98', 'abc', '1']) {
      const r = recusa({ [campo]: fora })
      assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro: `CST d${artigo} ${nome} fora da lista`, campo }, `${campo} ${fora}`)
    }
  }
})

// A faixa de 0 a 100 é do `lerPercentual` (testado acima): aqui, só que cada campo novo está ligado a ele, com o próprio rótulo.
test('lerEdicao liga cada alíquota e cada IBPT novo ao percentual: recusa com o rótulo do campo', () => {
  const campos = [
    ['aliquotaPis', 'Alíquota do PIS'], ['aliquotaCofins', 'Alíquota da COFINS'], ['aliquotaIpi', 'Alíquota do IPI'],
    ['ibptFederal', 'IBPT federal'], ['ibptEstadual', 'IBPT estadual'],
  ]
  for (const [campo, rotulo] of campos) {
    const r = recusa({ [campo]: '101' })
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro: `${rotulo} precisa ser um número de 0 a 100`, campo }, campo)
  }
})

test('CODIGOS_PIS_COFINS e CODIGOS_IPI: os códigos da Q10 com o uso da alíquota, sem os que a nota de saída não leva', () => {
  const uso = (lista: typeof CODIGOS_IPI) => Object.fromEntries(lista.map(c => [c.codigo, c.aliquota]))
  assert.deepEqual(uso(CODIGOS_PIS_COFINS), {
    '01': 'pede', '02': 'pede', '04': 'nao', '05': 'nao', '06': 'nao', '07': 'nao', '08': 'nao', '09': 'nao', '49': 'opcional', '99': 'opcional',
  })
  assert.deepEqual(uso(CODIGOS_IPI), { '': 'nao', '50': 'pede', '51': 'nao', '53': 'nao', '99': 'opcional' })
  assert.ok([...CODIGOS_PIS_COFINS, ...CODIGOS_IPI].every(c => c.nome.trim()), 'todo código tem o significado para a tela')
  assert.equal(CODIGOS_IPI.find(c => c.codigo === '')?.nome, 'Sem IPI')
})

test('usoDaAliquota: o código da lista diz se pede, não usa ou aceita a alíquota; código fora da lista é opcional', () => {
  assert.equal(usoDaAliquota('pis', '01'), 'pede')
  assert.equal(usoDaAliquota('cofins', '07'), 'nao')
  assert.equal(usoDaAliquota('pis', '49'), 'opcional')
  assert.equal(usoDaAliquota('ipi', '50'), 'pede')
  assert.equal(usoDaAliquota('ipi', '53'), 'nao')
  assert.equal(usoDaAliquota('ipi', ''), 'nao')
  assert.equal(usoDaAliquota('ipi', '99'), 'opcional')
  // O que a regra do CNPJ já tem e a lista da nota não: segue como hoje (alíquota livre).
  assert.equal(usoDaAliquota('pis', '03'), 'opcional')
  assert.equal(usoDaAliquota('ipi', '52'), 'opcional')
})

test('padraoEditavel traz os 17 campos, com código, alíquota, IBPT e IBS/CBS como a regra os dá', () => {
  const padrao = padraoEditavel({ ...PADRAO, ibptFederal: '13.45', ibptEstadual: '18.00' })
  assert.equal(CAMPOS_EDITAVEIS.length, 17)
  assert.deepEqual(Object.keys(padrao), [...CAMPOS_EDITAVEIS])
  assert.deepEqual(
    [padrao.cstPis, padrao.aliquotaPis, padrao.cstCofins, padrao.aliquotaCofins, padrao.cstIpi, padrao.aliquotaIpi, padrao.ibptFederal, padrao.ibptEstadual],
    ['01', '0.6500', '01', '3.0000', '99', '0', '13.45', '18.00'],
  )
  assert.deepEqual([padrao.cstIbsCbs, padrao.classTribIbsCbs], ['000', '000001'])
  // Regra sem IPI e sem IBPT: nulo vira vazio, e "Sem IPI" é o vazio.
  const semNada = padraoEditavel({ ...PADRAO, cstIpi: null })
  assert.deepEqual([semNada.cstIpi, semNada.ibptFederal, semNada.ibptEstadual], ['', '', ''])
})

test('aplicarEdicao leva código, alíquota e IBPT editados, e vazio é "sem"; sem edição a nota é a do padrão', () => {
  const nota = aplicarEdicao(PADRAO, { cstPis: '07', aliquotaPis: '', cstIpi: '', aliquotaIpi: '', ibptFederal: '20', ibptEstadual: '' })
  assert.deepEqual(nota, { ...PADRAO, cstPis: '07', aliquotaPis: '', cstIpi: '', aliquotaIpi: '', ibptFederal: '20', ibptEstadual: '' })
  assert.deepEqual(aplicarEdicao(PADRAO, {}), PADRAO)
})

test('camposMudados: percentual de PIS, COFINS, IPI e IBPT compara pelo número, não pelo texto', () => {
  const padrao = { ...PADRAO, ibptFederal: '31.60', ibptEstadual: '12.00' }
  assert.deepEqual(camposMudados(padrao, { ibptFederal: '31.6', ibptEstadual: '12', aliquotaPis: '0.65', aliquotaCofins: '3', aliquotaIpi: '0.0' }), [])
  assert.deepEqual(camposMudados(padrao, { ibptFederal: '20', aliquotaPis: '1.65', cstIpi: '50' }), [
    { campo: 'aliquotaPis', de: '0.6500', para: '1.65' },
    { campo: 'cstIpi', de: '99', para: '50' },
    { campo: 'ibptFederal', de: '31.60', para: '20' },
  ])
  // Vazio (sem valor) não é 0.
  assert.deepEqual(camposMudados(padrao, { ibptEstadual: '' }), [{ campo: 'ibptEstadual', de: '12.00', para: '' }])
  assert.deepEqual(camposMudados(PADRAO, { ibptFederal: '' }), [])
})

// P3: a regra cruzada, na edição, para o cartão, a recusa do vendedor e o log a verem sem regra própria.
/** A edição que a conferência devolve, para os testes que só olham o que ela leva. */
function conferida(padrao: Parameters<typeof conferirTributosComCodigo>[0], edicao: Parameters<typeof conferirTributosComCodigo>[1]) {
  const r = conferirTributosComCodigo(padrao, edicao)
  if (!r.ok) assert.fail(`devia aceitar, mas recusou: ${r.erro}`)
  return r.edicao
}

test('conferirTributosComCodigo zera a alíquota do tributo cujo código não a usa, só se a edição tocou o tributo', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(conferida(padrao, { cstPis: '07' }), { cstPis: '07', aliquotaPis: '' })
  assert.deepEqual(conferida(padrao, { cstPis: '07', aliquotaPis: '5' }), { cstPis: '07', aliquotaPis: '' })
  assert.deepEqual(conferida(padrao, { cstCofins: '09' }), { cstCofins: '09', aliquotaCofins: '' })
  assert.deepEqual(conferida(padrao, { cstIpi: '53', aliquotaIpi: '5' }), { cstIpi: '53', aliquotaIpi: '' })
  assert.deepEqual(conferida(padrao, { cstIpi: '' }), { cstIpi: '', aliquotaIpi: '' })
  // A alíquota sozinha, com o código da regra que não a usa: a alíquota sai.
  const regra07 = padraoEditavel({ ...PADRAO, cstPis: '07', aliquotaPis: null })
  assert.deepEqual(conferida(regra07, { aliquotaPis: '5' }), { aliquotaPis: '' })
})

test('conferirTributosComCodigo deixa a alíquota quando o código a pede ou a aceita, e não toca o que a edição não pediu', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(conferida(padrao, { cstCofins: '49', aliquotaCofins: '3' }), { cstCofins: '49', aliquotaCofins: '3' })
  assert.deepEqual(conferida(padrao, { cstPis: '02', aliquotaPis: '' }), { cstPis: '02', aliquotaPis: '' }, 'vazio digitado é escolha: só avisa na tela')
  assert.deepEqual(conferida(padrao, { cstIpi: '50', aliquotaIpi: '5' }), { cstIpi: '50', aliquotaIpi: '5' })
  assert.deepEqual(conferida(padrao, { cstIpi: '50', aliquotaIpi: '0' }), { cstIpi: '50', aliquotaIpi: '0' }, '0 digitado é uma alíquota')
  assert.deepEqual(conferida(padrao, { aliquotaPis: '1.65' }), { aliquotaPis: '1.65' }, 'o código da regra segue, só a alíquota mudou')
  // Código da regra fora da lista, sem editar o código: a alíquota editada vai como digitada.
  assert.deepEqual(conferida(padraoEditavel({ ...PADRAO, cstPis: '03' }), { aliquotaPis: '2' }), { aliquotaPis: '2' })
  // Sem edição, ou só do ICMS e do produto: a edição volta igual (inclusive regra com IPI 53 e alíquota 0 de hoje).
  const regra53 = padraoEditavel({ ...PADRAO, cstIpi: '53' })
  assert.deepEqual(conferida(regra53, {}), {})
  assert.deepEqual(conferida(regra53, { cfop: '6102', cstIcms: '40' }), { cfop: '6102', cstIcms: '40' })
  const recebida = { cstPis: '07' }
  conferirTributosComCodigo(padrao, recebida)
  assert.deepEqual(recebida, { cstPis: '07' })
})

// A alíquota que sobra do código antigo não vale para o novo: o IPI da regra leva '0' fixo (`tributacao.ts`), e o PIS e a COFINS levam a do código que tinham.
test('conferirTributosComCodigo recusa, com a frase e o campo, o código que pede alíquota trocado sem a alíquota no pedido', () => {
  const padrao = padraoEditavel(PADRAO)
  const casos: { edicao: Record<string, string>; campo: string; erro: string }[] = [
    { edicao: { cstIpi: '50' }, campo: 'aliquotaIpi', erro: 'Informe a alíquota do IPI: o CST 50 pede.' },
    { edicao: { cstPis: '02' }, campo: 'aliquotaPis', erro: 'Informe a alíquota do PIS: o CST 02 pede.' },
    { edicao: { cstCofins: '02' }, campo: 'aliquotaCofins', erro: 'Informe a alíquota da COFINS: o CST 02 pede.' },
  ]
  for (const { edicao, campo, erro } of casos) assert.deepEqual(conferirTributosComCodigo(padrao, edicao), { ok: false, erro, campo }, JSON.stringify(edicao))
  // Regra com PIS 49 e alíquota: trocar para o 01 sem dizer a alíquota também recusa, a que sobra era do 49.
  const regra49 = padraoEditavel({ ...PADRAO, cstPis: '49', aliquotaPis: '0.6500' })
  assert.deepEqual(conferirTributosComCodigo(regra49, { cstPis: '01' }), { ok: false, erro: 'Informe a alíquota do PIS: o CST 01 pede.', campo: 'aliquotaPis' })
})

test('conferirTributosComCodigo não recusa o código que pede alíquota quando o código é o da regra, ou o pedido traz a alíquota', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(conferirTributosComCodigo(padrao, { cstPis: '01' }), { ok: true, edicao: { cstPis: '01' } }, 'o mesmo código da regra não é troca')
  assert.deepEqual(conferirTributosComCodigo(padrao, { cstPis: '02', aliquotaPis: '1.65' }), { ok: true, edicao: { cstPis: '02', aliquotaPis: '1.65' } })
  assert.deepEqual(conferirTributosComCodigo(padrao, { cstIpi: '99' }), { ok: true, edicao: { cstIpi: '99' } })
})

test('conferirEdicaoDaNota devolve uma edição só: o ICMS conferido e a alíquota zerada dos códigos que não a usam', () => {
  const padrao = padraoEditavel(PADRAO)
  const interna = { exigeDifal: false }
  assert.deepEqual(
    conferirEdicaoDaNota(padrao, { cstIcms: '40', cstPis: '07', cstIpi: '53', aliquotaIpi: '5' }, interna),
    { ok: true, edicao: { cstIcms: '40', aliquotaIcms: '', cstPis: '07', aliquotaPis: '', cstIpi: '53', aliquotaIpi: '' } },
  )
  // A edição que chegou não muda, e sem edição nada muda.
  const recebida = { cstPis: '07' }
  conferirEdicaoDaNota(padrao, recebida, interna)
  assert.deepEqual(recebida, { cstPis: '07' })
  assert.deepEqual(conferirEdicaoDaNota(padrao, {}, interna), { ok: true, edicao: {} })
})

test('conferirEdicaoDaNota recusa pelo ICMS primeiro e depois pelo código que pede alíquota', () => {
  const padrao = padraoEditavel(PADRAO)
  const interna = { exigeDifal: false }
  const doIpi = { ok: false, erro: 'Informe a alíquota do IPI: o CST 50 pede.', campo: 'aliquotaIpi' }
  assert.deepEqual(conferirEdicaoDaNota(padrao, { cstIpi: '50' }, interna), doIpi)
  assert.deepEqual(conferirEdicaoDaNota(padrao, { cstIcms: '00', aliquotaIcms: '', cstIpi: '50' }, interna), {
    ok: false, erro: 'Informe a alíquota do ICMS: o CST 00 pede.', campo: 'aliquotaIcms',
  })
})

test('camposMudados lê a edição conferida: "Sem IPI" com regra sem IPI não conta, e o código sem alíquota mostra a alíquota que sai', () => {
  const semIpi = padraoEditavel({ ...PADRAO, cstIpi: null, aliquotaIpi: '' })
  assert.deepEqual(camposMudados(semIpi, conferida(semIpi, { cstIpi: '' })), [])
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(camposMudados(padrao, conferida(padrao, { cstIpi: '53', aliquotaIpi: '5' })), [
    { campo: 'cstIpi', de: '99', para: '53' },
    { campo: 'aliquotaIpi', de: '0', para: '' },
  ])
  // PIS 07 com a regra já sem alíquota: só o código mudou.
  const regraSemAliquota = padraoEditavel({ ...PADRAO, aliquotaPis: null })
  assert.deepEqual(camposMudados(regraSemAliquota, conferida(regraSemAliquota, { cstPis: '07' })), [{ campo: 'cstPis', de: '01', para: '07' }])
})

// P5: código que pede alíquota com a alíquota vazia na nota final só avisa; a nota sai.
test('avisosDaTributacao avisa o PIS, a COFINS e o IPI cujo código pede alíquota e a nota leva sem ela', () => {
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, aliquotaPis: '' }, CONTEXTO), ['A nota sai sem a alíquota do PIS.'])
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cstCofins: '02', aliquotaCofins: null }, CONTEXTO), ['A nota sai sem a alíquota da COFINS.'])
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cstIpi: '50', aliquotaIpi: '' }, CONTEXTO), ['A nota sai sem a alíquota do IPI.'])
  assert.equal(todosOsAvisos({ ...SEM_AVISO, aliquotaPis: '', aliquotaCofins: '', cstIpi: '50', aliquotaIpi: '' }, CONTEXTO).length, 3)
  // Cada aviso cai no campo da alíquota do próprio tributo, para a tela o pôr junto dele.
  const avisos = avisosDaTributacao({ ...SEM_AVISO, aliquotaPis: '', cstIpi: '50', aliquotaIpi: '' }, CONTEXTO)
  assert.deepEqual(avisos.aliquotaPis, ['A nota sai sem a alíquota do PIS.'])
  assert.deepEqual(avisos.aliquotaIpi, ['A nota sai sem a alíquota do IPI.'])
  assert.equal(avisos.aliquotaCofins, undefined, 'tributo sem aviso não aparece')
})

test('avisosDaTributacao não avisa quando a alíquota está lá (inclusive 0) ou o código não a pede', () => {
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cstCofins: '02', aliquotaCofins: '7.6' }, CONTEXTO), [])
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, aliquotaPis: '0' }, CONTEXTO), [], 'alíquota 0 é uma alíquota')
  for (const [cstPis, cstIpi] of [['07', '53'], ['49', '99'], ['03', '52'], ['99', '']]) {
    assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cstPis, aliquotaPis: '', cstIpi, aliquotaIpi: '' }, CONTEXTO), [], `${cstPis} ${cstIpi}`)
  }
  assert.deepEqual(todosOsAvisos({ ...SEM_AVISO, cstIpi: null, aliquotaIpi: '' }, CONTEXTO), [], 'regra sem IPI')
})

test('valorParaTela: a origem com o nome, o campo vazio por extenso e o padrão nulo como vazio (#845)', () => {
  assert.equal(valorParaTela('origem', '2'), '2 — Estrangeira, adquirida no mercado interno')
  assert.equal(valorParaTela('origem', '9'), '9', 'código fora da tabela aparece como veio')
  assert.equal(valorParaTela('cest', ''), 'vazio')
  assert.equal(valorParaTela('cfop', '5102'), '5102')
  assert.equal(valorParaTela('ncm', null), 'vazio')
  assert.equal(valorParaTela('origem', null), 'vazio')
  assert.equal(valorParaTela('cstIcms', '00'), '00 · Tributada integralmente')
  assert.equal(valorParaTela('cstIcms', '999'), '999', 'código fora da lista aparece como veio')
  assert.equal(valorParaTela('aliquotaIcms', '4.5'), '4,5%')
  assert.equal(valorParaTela('aliquotaIcms', ''), 'sem alíquota')
  assert.equal(valorParaTela('aliquotaIcms', null), 'sem alíquota')
})

// ─── #851 PR1: o CST e a classificação do IBS/CBS entram na lista de campos editáveis (sem alíquota, D2) ─────────────────────

test('lerEdicao lê a classificação do IBS/CBS aparada; vazio e o que não tem 6 números recusam, com a frase e o campo (cenário 1)', () => {
  assert.deepEqual(aceita({ classTribIbsCbs: '011003' }), { classTribIbsCbs: '011003' })
  assert.deepEqual(aceita({ classTribIbsCbs: ' 011003 ' }), { classTribIbsCbs: '011003' })
  const casos: [string, string][] = [
    ['', 'Informe a classificação tributária do IBS/CBS'],
    ['   ', 'Informe a classificação tributária do IBS/CBS'],
    ['12345', FRASE_CLASSIFICACAO_IBSCBS_FORMATO],
    ['0110033', FRASE_CLASSIFICACAO_IBSCBS_FORMATO],
    ['abc', FRASE_CLASSIFICACAO_IBSCBS_FORMATO],
    ['01100a', FRASE_CLASSIFICACAO_IBSCBS_FORMATO],
  ]
  for (const [classTribIbsCbs, erro] of casos) {
    const r = recusa({ classTribIbsCbs })
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro, campo: 'classTribIbsCbs' }, JSON.stringify(classTribIbsCbs))
  }
  const numero = recusa({ classTribIbsCbs: 11003 })
  assert.deepEqual({ erro: numero.erro, campo: numero.campo }, { erro: 'Classificação tributária do IBS/CBS: valor inválido, preencha com texto', campo: 'classTribIbsCbs' })
})

test('lerEdicao lê o CST do IBS/CBS de 3 números ou vazio; o resto recusa, com a frase e o campo (cenário 2)', () => {
  assert.deepEqual(aceita({ cstIbsCbs: '011' }), { cstIbsCbs: '011' })
  assert.deepEqual(aceita({ cstIbsCbs: ' 000 ' }), { cstIbsCbs: '000' })
  assert.deepEqual(aceita({ cstIbsCbs: '' }), { cstIbsCbs: '' })
  assert.deepEqual(aceita({ cstIbsCbs: '   ' }), { cstIbsCbs: '' })
  for (const cstIbsCbs of ['1', '01', '0110', 'abc', '01a']) {
    const r = recusa({ cstIbsCbs })
    assert.deepEqual({ erro: r.erro, campo: r.campo }, { erro: 'CST do IBS/CBS: use 3 números ou deixe em branco', campo: 'cstIbsCbs' }, cstIbsCbs)
  }
  assert.equal(recusa({ cstIbsCbs: 11 }).campo, 'cstIbsCbs')
})

test('lerEdicao não lê alíquota de IBS nem de CBS: o campo forjado fica de fora e o CST e a classificação passam (cenário 12)', () => {
  const forjado = { cstIbsCbs: '011', classTribIbsCbs: '011003', aliquotaCbs: '9', aliquotaIbs: '1', aliquotaIbsUf: '1', percentualReducaoAliquota: '60' }
  assert.deepEqual(aceita(forjado), { cstIbsCbs: '011', classTribIbsCbs: '011003' })
  assert.ok(!CAMPOS_EDITAVEIS.some(c => /aliquota(Cbs|Ibs)/i.test(c)), 'a lista de campos editáveis não tem alíquota de IBS ou CBS')
})

test('aplicarEdicao leva o CST e a classificação do IBS/CBS editados, e o CST vazio é "sem CST"', () => {
  assert.deepEqual(aplicarEdicao(PADRAO, { cstIbsCbs: '011', classTribIbsCbs: '011003' }), { ...PADRAO, cstIbsCbs: '011', classTribIbsCbs: '011003' })
  assert.deepEqual(aplicarEdicao(PADRAO, { classTribIbsCbs: '200001', cstIbsCbs: '' }), { ...PADRAO, classTribIbsCbs: '200001', cstIbsCbs: '' })
})

test('camposMudados e padraoEditavel: CST nulo na regra vale vazio, e editar o CST para vazio não é mudança (cenário 4)', () => {
  const semCst = { ...PADRAO, cstIbsCbs: null }
  assert.equal(padraoEditavel(semCst).cstIbsCbs, '')
  assert.deepEqual(camposMudados(semCst, { cstIbsCbs: '' }), [])
  assert.deepEqual(camposMudados(semCst, { cstIbsCbs: '011' }), [{ campo: 'cstIbsCbs', de: '', para: '011' }])
  assert.deepEqual(camposMudados(PADRAO, { cstIbsCbs: '000', classTribIbsCbs: '000001' }), [], 'igual ao padrão não conta')
  assert.deepEqual(camposMudados(PADRAO, { cstIbsCbs: '', classTribIbsCbs: '200001' }), [
    { campo: 'cstIbsCbs', de: '000', para: '' },
    { campo: 'classTribIbsCbs', de: '000001', para: '200001' },
  ])
})

// P1 do Luis (21/12): o CST da regra não acompanha a classificação trocada; sem CST no pedido, a edição o leva vazio.
test('conferirIbsCbs: classificação trocada sem CST no pedido leva o CST vazio (cenário 3)', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(conferirIbsCbs(padrao, { classTribIbsCbs: '200001' }), { classTribIbsCbs: '200001', cstIbsCbs: '' })
  assert.deepEqual(conferirIbsCbs(padrao, { cfop: '6102', classTribIbsCbs: '200001' }), { cfop: '6102', classTribIbsCbs: '200001', cstIbsCbs: '' })
})

test('conferirIbsCbs: o CST que veio no pedido fica, com a classificação trocada, igual ou vazio (cenário 3)', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(conferirIbsCbs(padrao, { classTribIbsCbs: '200001', cstIbsCbs: '200' }), { classTribIbsCbs: '200001', cstIbsCbs: '200' })
  assert.deepEqual(conferirIbsCbs(padrao, { classTribIbsCbs: '200001', cstIbsCbs: '000' }), { classTribIbsCbs: '200001', cstIbsCbs: '000' })
  assert.deepEqual(conferirIbsCbs(padrao, { classTribIbsCbs: '200001', cstIbsCbs: '' }), { classTribIbsCbs: '200001', cstIbsCbs: '' })
})

test('conferirIbsCbs não mexe quando a classificação não mudou: igual ao padrão, só o CST, ou sem IBS/CBS (cenário 3)', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(conferirIbsCbs(padrao, { classTribIbsCbs: '000001' }), { classTribIbsCbs: '000001' })
  assert.deepEqual(conferirIbsCbs(padrao, { cstIbsCbs: '200' }), { cstIbsCbs: '200' })
  assert.deepEqual(conferirIbsCbs(padrao, { cfop: '6102', cstIcms: '40' }), { cfop: '6102', cstIcms: '40' })
  assert.deepEqual(conferirIbsCbs(padrao, {}), {})
})

test('conferirIbsCbs não muda a edição recebida, e com a regra sem CST o cartão só mostra a classificação', () => {
  const padrao = padraoEditavel(PADRAO)
  const recebida = { classTribIbsCbs: '200001' }
  conferirIbsCbs(padrao, recebida)
  assert.deepEqual(recebida, { classTribIbsCbs: '200001' })
  const semCst = padraoEditavel({ ...PADRAO, cstIbsCbs: null })
  assert.deepEqual(camposMudados(semCst, conferirIbsCbs(semCst, { classTribIbsCbs: '200001' })), [
    { campo: 'classTribIbsCbs', de: '000001', para: '200001' },
  ])
  // O cartão "de → para" lê a edição conferida: o CST da regra sai "000 → vazio".
  assert.deepEqual(camposMudados(padrao, conferirIbsCbs(padrao, { classTribIbsCbs: '200001' })), [
    { campo: 'cstIbsCbs', de: '000', para: '' },
    { campo: 'classTribIbsCbs', de: '000001', para: '200001' },
  ])
})

test('conferirEdicaoDaNota leva o IBS/CBS no fim da cadeia, sobre a edição já conferida do ICMS e dos códigos', () => {
  const padrao = padraoEditavel(PADRAO)
  assert.deepEqual(
    conferirEdicaoDaNota(padrao, { cstIcms: '40', cstPis: '07', classTribIbsCbs: '200001' }, { exigeDifal: false }),
    { ok: true, edicao: { cstIcms: '40', aliquotaIcms: '', cstPis: '07', aliquotaPis: '', classTribIbsCbs: '200001', cstIbsCbs: '' } },
  )
  assert.deepEqual(conferirEdicaoDaNota(padrao, { classTribIbsCbs: '200001', cstIbsCbs: '200' }, { exigeDifal: false }), {
    ok: true, edicao: { classTribIbsCbs: '200001', cstIbsCbs: '200' },
  })
  // O IBS/CBS não recusa nada à parte: o erro que vale continua sendo o do ICMS.
  assert.deepEqual(conferirEdicaoDaNota(padrao, { cstIcms: '00', aliquotaIcms: '', classTribIbsCbs: '200001' }, { exigeDifal: false }), {
    ok: false, erro: 'Informe a alíquota do ICMS: o CST 00 pede.', campo: 'aliquotaIcms',
  })
})

// #846: o que a NF guarda para reabrir a recusa tem que passar de novo pela conferência do servidor, que reaplica a edição no reenvio do vendedor.

test('edicaoParaGuardar guarda só o que difere do padrão: campo igual, em outro formato, fica de fora', () => {
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cfop: '5102', ncm: '87116010', aliquotaPis: '0.65', ibptFederal: '' }, SEM_DIFAL), { ncm: '87116010' })
  assert.deepEqual(edicaoParaGuardar(PADRAO, {}, SEM_DIFAL), {})
})

test('edicaoParaGuardar leva a alíquota do par do código trocado, mesmo igual ao padrão: ICMS, PIS, COFINS e IPI', () => {
  const casos: [string, Parameters<typeof edicaoParaGuardar>[0], Record<string, string>][] = [
    ['ICMS', { ...PADRAO, aliquotaIcms: '4.00' }, { cstIcms: '00', aliquotaIcms: '4' }],
    ['PIS', PADRAO, { cstPis: '02', aliquotaPis: '0.65' }],
    ['COFINS', PADRAO, { cstCofins: '02', aliquotaCofins: '3' }],
    ['IPI', PADRAO, { cstIpi: '50', aliquotaIpi: '0' }],
  ]
  for (const [tributo, padrao, edicao] of casos) assert.deepEqual(edicaoParaGuardar(padrao, edicao, SEM_DIFAL), edicao, tributo)
})

test('edicaoParaGuardar só leva a alíquota que a edição trouxe, e só com o código trocado', () => {
  // Código igual ao da regra: a alíquota igual ao padrão não é escolha.
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cstPis: '01', aliquotaPis: '0.65' }, SEM_DIFAL), {})
  // Código trocado sem alíquota na edição (um código que a aceita sem ela): não inventa uma.
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cstPis: '99' }, SEM_DIFAL), { cstPis: '99' })
  // Alíquota editada com o código da regra: já é uma mudança, vai como veio.
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cstPis: '01', aliquotaPis: '1.65' }, SEM_DIFAL), { aliquotaPis: '1.65' })
  // A alíquota de um tributo não vai pelo código de outro.
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cstPis: '02', aliquotaPis: '0.65', aliquotaCofins: '3' }, SEM_DIFAL), { cstPis: '02', aliquotaPis: '0.65' })
})

// #851: o CST do IBS/CBS vai junto da classificação trocada, igual ao da regra ou não. O CST vazio não vai: com a classificação trocada a
// releitura o esvazia (`conferirIbsCbs`), e guardado viraria "digitado" na recusa reaberta, com um "Voltar" que não desfaz nada (achado do bot na #1036).
test('edicaoParaGuardar guarda o CST do IBS/CBS que veio com a classificação trocada, também igual ao da regra, e a releitura o leva', () => {
  const padrao = padraoEditavel(PADRAO)
  for (const [pedido, guardadaEsperada] of [
    [{ classTribIbsCbs: '200001', cstIbsCbs: '000' }, { classTribIbsCbs: '200001', cstIbsCbs: '000' }],
    [{ classTribIbsCbs: '200001', cstIbsCbs: '200' }, { classTribIbsCbs: '200001', cstIbsCbs: '200' }],
    [{ classTribIbsCbs: '200001', cstIbsCbs: '' }, { classTribIbsCbs: '200001' }],
  ] as const) {
    const enviada = conferirEdicaoDaNota(padrao, aceita(pedido), SEM_DIFAL)
    if (!enviada.ok) assert.fail(`${JSON.stringify(pedido)} devia passar no envio: ${enviada.erro}`)
    const guardada = edicaoParaGuardar(PADRAO, enviada.edicao, SEM_DIFAL)
    assert.deepEqual(guardada, guardadaEsperada, JSON.stringify(pedido))
    const reaplicada = conferirEdicaoDaNota(padrao, aceita(guardada), SEM_DIFAL)
    assert.ok(reaplicada.ok, JSON.stringify(pedido))
    assert.deepEqual(aplicarEdicao(PADRAO, reaplicada.edicao), aplicarEdicao(PADRAO, enviada.edicao), JSON.stringify(pedido))
  }
})

test('edicaoParaGuardar: classificação trocada sem CST no pedido guarda só a classificação, e a releitura deriva o CST vazio; sem a classificação trocada o CST igual ao da regra fica de fora', () => {
  const padrao = padraoEditavel(PADRAO)
  const enviada = conferirEdicaoDaNota(padrao, aceita({ classTribIbsCbs: '200001' }), SEM_DIFAL)
  if (!enviada.ok) assert.fail(enviada.erro)
  assert.equal(enviada.edicao.cstIbsCbs, '', 'o envio leva o CST vazio que a conferência pôs')
  const guardada = edicaoParaGuardar(PADRAO, enviada.edicao, SEM_DIFAL)
  assert.deepEqual(guardada, { classTribIbsCbs: '200001' })
  const reaplicada = conferirEdicaoDaNota(padrao, aceita(guardada), SEM_DIFAL)
  assert.ok(reaplicada.ok)
  assert.deepEqual(reaplicada.edicao, enviada.edicao, 'a releitura chega à mesma edição do envio')
  assert.equal(aplicarEdicao(PADRAO, reaplicada.edicao).cstIbsCbs, '')
  // O CST sozinho, igual ao da regra, e a classificação de volta ao padrão não são escolha: nada a guardar.
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cstIbsCbs: '000' }, SEM_DIFAL), {})
  assert.deepEqual(edicaoParaGuardar(PADRAO, { classTribIbsCbs: '000001', cstIbsCbs: '000' }, SEM_DIFAL), {})
  assert.deepEqual(edicaoParaGuardar(PADRAO, { cstIbsCbs: '200' }, SEM_DIFAL), { cstIbsCbs: '200' })
})

test('edicaoParaGuardar: o CST vazio é escolha quando a classificação não trocou, e sem CST na regra a classificação trocada guarda só ela', () => {
  // Classificação da regra e CST esvaziado: a releitura não o deriva, então a edição guarda o vazio.
  const padrao = padraoEditavel(PADRAO)
  const soOCstVazio = conferirEdicaoDaNota(padrao, aceita({ cstIbsCbs: '' }), SEM_DIFAL)
  if (!soOCstVazio.ok) assert.fail(soOCstVazio.erro)
  const guardada = edicaoParaGuardar(PADRAO, soOCstVazio.edicao, SEM_DIFAL)
  assert.deepEqual(guardada, { cstIbsCbs: '' })
  const reaplicada = conferirEdicaoDaNota(padrao, aceita(guardada), SEM_DIFAL)
  assert.ok(reaplicada.ok)
  assert.deepEqual(reaplicada.edicao, { cstIbsCbs: '' })
  // Regra sem CST: o vazio já é o padrão, e a conferência o põe de novo na releitura.
  const semCst: TributacaoNota = { ...PADRAO, cstIbsCbs: '' }
  const enviada = conferirEdicaoDaNota(padraoEditavel(semCst), aceita({ classTribIbsCbs: '200001' }), SEM_DIFAL)
  if (!enviada.ok) assert.fail(enviada.erro)
  const guardadaSemCst = edicaoParaGuardar(semCst, enviada.edicao, SEM_DIFAL)
  assert.deepEqual(guardadaSemCst, { classTribIbsCbs: '200001' })
  const reaplicadaSemCst = conferirEdicaoDaNota(padraoEditavel(semCst), aceita(guardadaSemCst), SEM_DIFAL)
  assert.ok(reaplicadaSemCst.ok)
  assert.deepEqual(aplicarEdicao(semCst, reaplicadaSemCst.edicao), aplicarEdicao(semCst, enviada.edicao))
})

// Achado do bot na #1036, o mesmo padrão do CST do IBS/CBS: a alíquota vazia que a conferência deriva do código que não a usa
// (`conferirIcms`, `conferirTributosComCodigo`) é derivada. Guardada, a recusa reaberta a lê como digitada e o "Voltar" do código a deixa
// vazia com o código de volta ao da regra (ICMS 00: "Informe a alíquota do ICMS").
const ICMS_00: TributacaoNota = { ...PADRAO, cstIcms: '00', aliquotaIcms: '12.00' }
const CODIGO_QUE_TIRA_A_ALIQUOTA: [string, TributacaoNota, Record<string, string>][] = [
  ['ICMS 00 para 40', ICMS_00, { cstIcms: '40' }],
  ['PIS 01 para 07', PADRAO, { cstPis: '07' }],
  ['COFINS 01 para 04', PADRAO, { cstCofins: '04' }],
  ['IPI 99 para 53', PADRAO, { cstIpi: '53' }],
  ['IPI 99 para sem IPI', PADRAO, { cstIpi: '' }],
]

test('edicaoParaGuardar: a alíquota vazia que o código trocado deriva não vai, e a releitura a deriva de novo (ICMS, PIS, COFINS e IPI)', () => {
  for (const [nome, regra, pedido] of CODIGO_QUE_TIRA_A_ALIQUOTA) {
    const padrao = padraoEditavel(regra)
    const enviada = conferirEdicaoDaNota(padrao, aceita(pedido), SEM_DIFAL)
    if (!enviada.ok) assert.fail(`${nome} devia passar no envio: ${enviada.erro}`)
    const campoDaAliquota = Object.keys(pedido)[0].replace('cst', 'aliquota')
    assert.equal(enviada.edicao[campoDaAliquota as keyof typeof enviada.edicao], '', `${nome}: o envio leva a alíquota vazia que a conferência põe`)
    const guardada = edicaoParaGuardar(regra, enviada.edicao, SEM_DIFAL)
    assert.deepEqual(guardada, pedido, `${nome}: a coluna guarda só o código`)
    const reaplicada = conferirEdicaoDaNota(padrao, aceita(guardada), SEM_DIFAL)
    assert.ok(reaplicada.ok, nome)
    assert.deepEqual(reaplicada.edicao, enviada.edicao, `${nome}: a releitura chega à mesma edição do envio`)
    assert.deepEqual(aplicarEdicao(regra, reaplicada.edicao), aplicarEdicao(regra, enviada.edicao), nome)
  }
})

test('edicaoParaGuardar: alíquota digitada, alíquota do par do código trocado e alíquota vazia que é escolha continuam guardadas', () => {
  const semAliquota: TributacaoNota = { ...ICMS_00, cstIcms: '60', aliquotaIcms: '' }
  const casos: [string, TributacaoNota, Record<string, string>, Record<string, string>][] = [
    ['ICMS: código que pede, alíquota digitada', semAliquota, { cstIcms: '00', aliquotaIcms: '18' }, { cstIcms: '00', aliquotaIcms: '18' }],
    ['ICMS: só a alíquota digitada', ICMS_00, { aliquotaIcms: '18' }, { aliquotaIcms: '18' }],
    ['PIS 01 para 02: leva a alíquota do padrão junto', PADRAO, { cstPis: '02', aliquotaPis: '0.65' }, { cstPis: '02', aliquotaPis: '0.65' }],
    ['PIS 02 com a alíquota digitada vazia: a nota sai e a tela avisa', PADRAO, { cstPis: '02', aliquotaPis: '' }, { cstPis: '02', aliquotaPis: '' }],
    ['PIS 01 da regra com a alíquota esvaziada', PADRAO, { aliquotaPis: '' }, { aliquotaPis: '' }],
    ['IPI 99 para 50 com a alíquota esvaziada pela troca', PADRAO, { cstIpi: '50', aliquotaIpi: '' }, { cstIpi: '50', aliquotaIpi: '' }],
    ['IPI 99 para 50 digitando 0', PADRAO, { cstIpi: '50', aliquotaIpi: '0' }, { cstIpi: '50', aliquotaIpi: '0' }],
    ['COFINS 01 para 99 (opcional) com alíquota vazia', PADRAO, { cstCofins: '99', aliquotaCofins: '' }, { cstCofins: '99', aliquotaCofins: '' }],
  ]
  for (const [nome, regra, pedido, esperada] of casos) {
    const enviada = conferirEdicaoDaNota(padraoEditavel(regra), aceita(pedido), SEM_DIFAL)
    if (!enviada.ok) assert.fail(`${nome} devia passar no envio: ${enviada.erro}`)
    assert.deepEqual(edicaoParaGuardar(regra, enviada.edicao, SEM_DIFAL), esperada, nome)
  }
})

test('edicaoParaGuardar: com DIFAL a alíquota vazia do ICMS não é derivada, e o código que pede alíquota digitada vazia a mantém', () => {
  // A venda com DIFAL usa a alíquota em qualquer código: o vazio é escolha de quem apagou o campo, e a conferência o recusa.
  assert.deepEqual(edicaoParaGuardar(ICMS_00, { cstIcms: '40', aliquotaIcms: '' }, COM_DIFAL), { cstIcms: '40', aliquotaIcms: '' })
  assert.deepEqual(edicaoParaGuardar(ICMS_00, { cstIcms: '40', aliquotaIcms: '' }, SEM_DIFAL), { cstIcms: '40' })
  assert.deepEqual(conferirEdicaoDaNota(padraoEditavel(ICMS_00), aceita({ cstIcms: '40', aliquotaIcms: '' }), COM_DIFAL), { ok: false, erro: FRASE_DIFAL, campo: 'aliquotaIcms' })
  // Código que pede alíquota (ICMS 00) com a alíquota vazia: o par do código trocado leva o vazio, com ou sem DIFAL (a conferência o recusa).
  const semAliquota: TributacaoNota = { ...ICMS_00, cstIcms: '60', aliquotaIcms: '' }
  for (const ctx of [SEM_DIFAL, COM_DIFAL]) assert.deepEqual(edicaoParaGuardar(semAliquota, { cstIcms: '00', aliquotaIcms: '' }, ctx), { cstIcms: '00', aliquotaIcms: '' })
})

test('uma edição guardada no formato antigo, com a alíquota vazia derivada, relida pelo código novo dá a mesma nota', () => {
  for (const [nome, regra, pedido] of CODIGO_QUE_TIRA_A_ALIQUOTA) {
    const padrao = padraoEditavel(regra)
    const campoDaAliquota = Object.keys(pedido)[0].replace('cst', 'aliquota')
    const antiga = { ...pedido, [campoDaAliquota]: '' }
    const daAntiga = conferirEdicaoDaNota(padrao, aceita(antiga), SEM_DIFAL)
    const daNova = conferirEdicaoDaNota(padrao, aceita(pedido), SEM_DIFAL)
    assert.ok(daAntiga.ok && daNova.ok, nome)
    assert.deepEqual(daAntiga.edicao, daNova.edicao, `${nome}: a edição conferida é a mesma`)
    assert.deepEqual(aplicarEdicao(regra, daAntiga.edicao), aplicarEdicao(regra, daNova.edicao), `${nome}: a nota sai igual`)
  }
})

test('a edição guardada, relida e conferida de novo, dá a mesma nota', () => {
  const regras = [
    { ...PADRAO, aliquotaIcms: '4.00' },
    PADRAO,
  ]
  const edicoes: Record<string, string>[] = [
    { cstIcms: '00', aliquotaIcms: '4' },
    { cstPis: '02', aliquotaPis: '0.65' },
    { cstCofins: '02', aliquotaCofins: '3' },
    { cstIpi: '50', aliquotaIpi: '0' },
    { cstPis: '02', aliquotaPis: '0.65', cstCofins: '02', aliquotaCofins: '3', cstIpi: '50', aliquotaIpi: '0', ncm: '87116010' },
    { cstIcms: '40', cstPis: '07', cstIpi: '' },
  ]
  for (const regra of regras) {
    for (const entrada of edicoes) {
      const padrao = padraoEditavel(regra)
      const enviada = conferirEdicaoDaNota(padrao, aceita(entrada), SEM_DIFAL)
      if (!enviada.ok) assert.fail(`${JSON.stringify(entrada)} devia passar no envio: ${enviada.erro}`)
      const guardada = edicaoParaGuardar(regra, enviada.edicao, SEM_DIFAL)
      const reaplicada = conferirEdicaoDaNota(padrao, aceita(guardada), SEM_DIFAL)
      assert.ok(reaplicada.ok, `${JSON.stringify(entrada)} guardada como ${JSON.stringify(guardada)}: ${reaplicada.ok ? '' : reaplicada.erro}`)
      assert.deepEqual(aplicarEdicao(regra, reaplicada.edicao), aplicarEdicao(regra, enviada.edicao), JSON.stringify(entrada))
    }
  }
})

test('valorParaTela dá nome ao CST de PIS, COFINS e IPI e o "Sem IPI" ao vazio; o percentual sai normalizado e o vazio é dito por extenso', () => {
  assert.equal(valorParaTela('cstPis', '01'), '01 · Operação tributável com alíquota básica')
  assert.equal(valorParaTela('cstCofins', '07'), '07 · Operação isenta da contribuição')
  assert.equal(valorParaTela('cstPis', '03'), '03', 'código fora da lista aparece como veio')
  assert.equal(valorParaTela('cstPis', ''), 'vazio')
  assert.equal(valorParaTela('cstIpi', '50'), '50 · Saída tributada')
  assert.equal(valorParaTela('cstIpi', ''), 'Sem IPI')
  assert.equal(valorParaTela('cstIpi', null), 'Sem IPI')
  assert.equal(valorParaTela('aliquotaPis', '0.6500'), '0,65%', 'o zero que sobra do banco não aparece')
  assert.equal(valorParaTela('aliquotaIpi', '0'), '0%')
  assert.equal(valorParaTela('aliquotaCofins', ''), 'sem alíquota')
  assert.equal(valorParaTela('ibptFederal', '31.60'), '31,6%')
  assert.equal(valorParaTela('ibptEstadual', ''), 'sem percentual')
})

test('percentualParaDigitar mostra o percentual do banco como se digita, com vírgula, e o vazio segue vazio', () => {
  assert.equal(percentualParaDigitar('0.6500'), '0,65')
  assert.equal(percentualParaDigitar('4.00'), '4')
  assert.equal(percentualParaDigitar('12.5'), '12,5')
  assert.equal(percentualParaDigitar('0'), '0')
  assert.equal(percentualParaDigitar(''), '')
  assert.deepEqual(lerPercentual(percentualParaDigitar('0.6500')), { ok: true, valor: '0.65' }, 'o que o campo mostra, relido, é o mesmo valor')
})

test('aliquotaAoTrocarCodigo: o código que cobra não herda o 0 de quem não cobrava; fora disso a alíquota fica como está', () => {
  // IPI 99 da regra leva '0' fixo; o 50 cobra, e o 0 herdado sairia na nota sem aviso.
  assert.equal(aliquotaAoTrocarCodigo('cstIpi', '50', '0'), '')
  assert.equal(aliquotaAoTrocarCodigo('cstIpi', '50', '0.00'), '')
  assert.equal(aliquotaAoTrocarCodigo('cstPis', '02', '0'), '')
  assert.equal(aliquotaAoTrocarCodigo('cstCofins', '01', '0'), '')
  // Alíquota de verdade e vazia não se mexem; o 99 e o 49 aceitam o 0.
  assert.equal(aliquotaAoTrocarCodigo('cstPis', '02', '0.6500'), undefined)
  assert.equal(aliquotaAoTrocarCodigo('cstIpi', '50', ''), undefined)
  assert.equal(aliquotaAoTrocarCodigo('cstIpi', '99', '0'), undefined)
  assert.equal(aliquotaAoTrocarCodigo('cstPis', '49', '0'), undefined)
  // O ICMS decide pela venda (DIFAL), não por esta regra, e o código que não usa alíquota esconde o campo.
  assert.equal(aliquotaAoTrocarCodigo('cstIcms', '00', '0'), undefined)
  assert.equal(aliquotaAoTrocarCodigo('cstPis', '07', '0'), undefined)
})

// #848: a nota de um CNPJ sem regra fiscal parte de um padrão em branco, e só a edição o preenche.
const EM_BRANCO = tributacaoPorDestino({ moto: { ncm: '87116000', cest: '', origem: '0' } }, REGRA_EM_BRANCO, false)
const SEIS = { naturezaOperacao: 'Venda de moto', cfop: '5102', cstIcms: '40', cstPis: '49', cstCofins: '49', classTribIbsCbs: '000001' }

test('faltasDaNotaSemRegra lista os obrigatórios ausentes ou em branco, na ordem da conferência; completo não falta nada', () => {
  assert.deepEqual(faltasDaNotaSemRegra(SEIS), [])
  assert.deepEqual(faltasDaNotaSemRegra({}), ['naturezaOperacao', 'cfop', 'cstIcms', 'cstPis', 'cstCofins', 'classTribIbsCbs'])
  for (const campo of Object.keys(SEIS)) {
    assert.deepEqual(faltasDaNotaSemRegra({ ...SEIS, [campo]: undefined }), [campo], `sem ${campo}`)
    assert.deepEqual(faltasDaNotaSemRegra({ ...SEIS, [campo]: '  ' }), [campo], `${campo} só com espaço`)
    assert.deepEqual(faltasDaNotaSemRegra({ ...SEIS, [campo]: null }), [campo], `${campo} nulo`)
  }
})

test('o padrão em branco não traz nenhum obrigatório: a nota sem regra só os tem pela edição; NCM e origem vêm da ficha', () => {
  assert.deepEqual(faltasDaNotaSemRegra(EM_BRANCO), Object.keys(SEIS))
  assert.deepEqual([EM_BRANCO.ncm, EM_BRANCO.origem], ['87116000', '0'])
})

test('edição completa de nota sem regra: guardar e reler devolve os mesmos 6, sem derivar nada que os apague', () => {
  const casos: Record<string, string>[] = [
    SEIS,
    { ...SEIS, cstIcms: '00', aliquotaIcms: '12', cstPis: '01', aliquotaPis: '1.65', cstCofins: '02', aliquotaCofins: '7.6', cstIbsCbs: '011' },
    { ...SEIS, cstIcms: '40', aliquotaIcms: '', cstPis: '07', cstCofins: '07', cstIbsCbs: '' },
  ]
  for (const entrada of casos) {
    const lida = lerEdicao(entrada)
    assert.ok(lida.ok)
    const conferida = conferirEdicaoDaNota(padraoEditavel(EM_BRANCO), lida.edicao, { exigeDifal: false })
    assert.ok(conferida.ok)
    const guardada = edicaoParaGuardar(EM_BRANCO, conferida.edicao, { exigeDifal: false })
    const relida = lerEdicao(guardada)
    assert.ok(relida.ok)
    assert.deepEqual(faltasDaNotaSemRegra(relida.edicao), [], JSON.stringify(entrada))
    // O reenvio confere a edição guardada de novo (deriva o que a coluna não guarda): a nota é a mesma.
    const reconferida = conferirEdicaoDaNota(padraoEditavel(EM_BRANCO), relida.edicao, { exigeDifal: false })
    assert.ok(reconferida.ok)
    assert.deepEqual(aplicarEdicao(EM_BRANCO, reconferida.edicao), aplicarEdicao(EM_BRANCO, conferida.edicao))
  }
})
