import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anosDaObservacao, LIMITE_OBSERVACAO_NF, observacaoDaNota, observacaoDoPayload, observacaoEditada, observacoesVendaMoto, tentativaEditada, TEXTO_GARANTIA, textoTemOAno } from './nfe-observacoes'

const base = {
  marca: 'MOTO CHEFE',
  modeloNome: 'X12',
  chassi: 'HL5TCAH33S9W66988',
  motor: 'M123',
  tipoMotor: 'Hub',
  categoria: 'autopropelido',
  potencia: '1000',
  cor: 'PRETA',
}

test('garantia primeiro, ficha do veículo depois, linha por campo', () => {
  assert.equal(
    observacoesVendaMoto(base),
    `${TEXTO_GARANTIA}\n\nMarca: MOTO CHEFE\nModelo: X12\nChassi: HL5TCAH33S9W66988\nMotor: M123\n` +
      'Categoria: autopropelido\nPotência: 1000\nCor: PRETA',
  )
})

test('sem número de motor, usa o tipo de motor do modelo', () => {
  assert.match(observacoesVendaMoto({ ...base, motor: null }), /\nMotor: Hub\n/)
})

test('campo vazio ou em branco vira N/I', () => {
  const t = observacoesVendaMoto({ ...base, motor: null, tipoMotor: '', cor: '  ', potencia: null })
  assert.match(t, /\nMotor: N\/I\n/)
  assert.match(t, /\nPotência: N\/I\n/)
  assert.match(t, /\nCor: N\/I$/)
})

const PADRAO = 'texto padrão da garantia'

test('texto editado vale para a nota, sem os espaços das pontas', () => {
  assert.deepEqual(observacaoDaNota('  GARANTIA DE 6 MESES\nChassi X  ', PADRAO), { ok: true, texto: 'GARANTIA DE 6 MESES\nChassi X' })
})

test('sem texto editado, ou só com espaços, a nota sai com o padrão', () => {
  for (const vazio of [undefined, null, '', '   \n ']) {
    assert.deepEqual(observacaoDaNota(vazio, PADRAO), { ok: true, texto: PADRAO })
  }
})

test('texto no limite passa; um caractere acima é recusado com o tamanho na frase', () => {
  const noLimite = 'a'.repeat(LIMITE_OBSERVACAO_NF)
  assert.deepEqual(observacaoDaNota(noLimite, PADRAO), { ok: true, texto: noLimite })
  const r = observacaoDaNota(noLimite + 'b', PADRAO)
  assert.equal(r.ok, false)
  assert.match(!r.ok ? r.error : '', /4\.500 caracteres/)
})

test('lê do payload gravado o texto que foi na nota', () => {
  assert.equal(observacaoDoPayload({ informacoesAdicionais: 'editado' }), 'editado')
  for (const sem of [null, {}, { informacoesAdicionais: null }, { informacoesAdicionais: 12 }]) {
    assert.equal(observacaoDoPayload(sem), null)
  }
})

test('só conta como editado o texto da recusa diferente do padrão de agora', () => {
  assert.equal(observacaoEditada('EDITADO', PADRAO), 'EDITADO')
  assert.equal(observacaoEditada(PADRAO, PADRAO), null)
  assert.equal(observacaoEditada(null, PADRAO), null)
  assert.equal(observacaoEditada('', PADRAO), null)
})

const ANOS = { anoFabricacao: '2026', anoModelo: '2027' }

test('sem a opção do grupo, o texto é o de sempre, sem linha de ano', () => {
  assert.equal(observacoesVendaMoto(base, undefined), observacoesVendaMoto(base))
  assert.doesNotMatch(observacoesVendaMoto(base), /ACONTECER PRIMEIRO|Ano fabricação/)
})

test('com a opção: a revisão vale o que acontecer primeiro, e a linha do ano vem depois do modelo', () => {
  assert.equal(
    observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS }),
    'GARANTIA DE 90 DIAS CONFORME CDC + 9 MESES PARA MOTOR, BATERIA E MODULO ' +
      '(TOTALIZANDO 1 ANO) MANTENDO AS REVISÕES EM DIA. AS REVISÕES DEVERÃO SER ' +
      'REALIZADAS NO PERÍODO DE 3 MESES OU 2000KM RODADOS, O QUE ACONTECER PRIMEIRO. ' +
      'OS DEMAIS COMPONENTES A GARANTIA É DE 90 DIAS CONFORME CDC. Garantia não cobre danos causados por ' +
      'mau uso da parte do cliente.\n\nMarca: MOTO CHEFE\nModelo: X12\nAno fabricação/modelo: 2026/2027\n' +
      'Chassi: HL5TCAH33S9W66988\nMotor: M123\nCategoria: autopropelido\nPotência: 1000\nCor: PRETA',
  )
})

test('com a opção e sem ano ainda digitado, a linha mostra N/I', () => {
  assert.match(observacoesVendaMoto(base, { anoRevisao: true, anos: null }), /\nAno fabricação\/modelo: N\/I\n/)
})

test('o texto editado continua valendo no lugar do padrão, mesmo com a opção ligada', () => {
  const padrao = observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS })
  assert.deepEqual(observacaoDaNota('GARANTIA CURTA', padrao), { ok: true, texto: 'GARANTIA CURTA' })
})

test('a linha do ano não é edição: o reenvio com o ano corrigido sai com o padrão novo (#439)', () => {
  const antigo = observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS })
  const novo = observacoesVendaMoto(base, { anoRevisao: true, anos: { anoFabricacao: '2026', anoModelo: '2028' } })
  assert.equal(observacaoEditada(antigo, novo), null)
})

test('texto editado de verdade continua sendo edição, mesmo com o ano diferente', () => {
  const antigo = observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS }) + '\nEXTRA'
  const novo = observacoesVendaMoto(base, { anoRevisao: true, anos: { anoFabricacao: '2026', anoModelo: '2028' } })
  assert.equal(observacaoEditada(antigo, novo), antigo)
})

test('tentativa com a opção não é edição quando a chave saiu do grupo: o reenvio volta ao texto de hoje (#498)', () => {
  const tentativa = observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS })
  assert.equal(tentativaEditada(tentativa, base, observacoesVendaMoto(base)), null)
})

test('texto editado sobre a tentativa com a opção continua sendo edição', () => {
  const tentativa = observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS }) + '\nEXTRA'
  assert.equal(tentativaEditada(tentativa, base, observacoesVendaMoto(base)), tentativa)
})

test('moto mudou depois da recusa: a tentativa com a opção segue como edição, como qualquer padrão antigo', () => {
  const tentativa = observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS })
  const outra = { ...base, cor: 'AZUL' }
  assert.equal(tentativaEditada(tentativa, outra, observacoesVendaMoto(outra)), tentativa)
})

test('tentativa sem ano segue a regra de sempre: igual ao padrão de hoje não é edição, diferente é', () => {
  assert.equal(tentativaEditada(observacoesVendaMoto(base), base, observacoesVendaMoto(base)), null)
  const comExtra = observacoesVendaMoto(base) + '\nEXTRA'
  assert.equal(tentativaEditada(comExtra, base, observacoesVendaMoto(base)), comExtra)
})

test('lê os anos da linha da tentativa gravada; sem linha ou com N/I, não há anos', () => {
  assert.deepEqual(anosDaObservacao(observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS })), ANOS)
  assert.equal(anosDaObservacao(observacoesVendaMoto(base, { anoRevisao: true, anos: null })), null)
  assert.equal(anosDaObservacao(observacoesVendaMoto(base)), null)
  assert.equal(anosDaObservacao(null), null)
})

test('o texto traz o ano em uso só se a linha do ano bate com os anos informados', () => {
  assert.equal(textoTemOAno(observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS }), ANOS), true)
  assert.equal(textoTemOAno('GARANTIA DA LOJA', ANOS), false)
  assert.equal(textoTemOAno(observacoesVendaMoto(base, { anoRevisao: true, anos: ANOS }), { anoFabricacao: '2025', anoModelo: '2026' }), false)
})
