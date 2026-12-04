import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  fatorDaPremiacao, paramsDoSimulador, percentualDoSimulador, proximaFaixaDoSimulador, simularGanhos, valorInicialDoSimulador,
} from './simulador-comissao'

const faixas = [
  { valorMinimoVendas: '150000', premiacao: '500' },
  { valorMinimoVendas: '180000', premiacao: '1200' },
]
const cheio = 186300
const liquido = 180000

test('forma 1 começa no cheio do período; forma 2 e sem forma começam no líquido', () => {
  assert.equal(valorInicialDoSimulador({ forma: 'forma_1', cheio, liquido }), cheio)
  assert.equal(valorInicialDoSimulador({ forma: 'forma_2', cheio, liquido }), liquido)
  assert.equal(valorInicialDoSimulador({ forma: 'sem_forma', cheio, liquido }), liquido)
})

test('forma 1 proporciona a premiação pelo líquido/cheio; as outras formas usam o valor direto', () => {
  assert.equal(fatorDaPremiacao({ forma: 'forma_1', cheio, liquido }), liquido / cheio)
  assert.equal(fatorDaPremiacao({ forma: 'forma_1', cheio: 0, liquido: 0 }), 1)
  assert.equal(fatorDaPremiacao({ forma: 'forma_2', cheio, liquido }), 1)
  assert.equal(fatorDaPremiacao({ forma: 'sem_forma', cheio, liquido }), 1)
})

test('percentual é a regra de moto própria nas formas 1 e 2; sem regra fica null, não 0,5%', () => {
  assert.equal(percentualDoSimulador('forma_1', 1, 0.5), 1)
  assert.equal(percentualDoSimulador('forma_2', 1.5, 0.5), 1.5)
  assert.equal(percentualDoSimulador('forma_1', null, 0.5), null)
})

test('sem forma usa o percentual do cadastro, mesmo que haja regra', () => {
  assert.equal(percentualDoSimulador('sem_forma', 1, 0.5), 0.5)
  assert.equal(percentualDoSimulador('sem_forma', null, 0.5), 0.5)
})

test('forma 1: comissão é o valor simulado x %; premiação sai do líquido proporcional', () => {
  const r = simularGanhos(cheio, { percentual: 1, fator: liquido / cheio }, faixas)
  assert.equal(r.comissao, 1863)      // 186.300 x 1%
  assert.equal(r.premiacao, 1200)     // 186.300 x 180.000/186.300 = 180.000, faixa de 180.000
  assert.equal(r.total, 3063)
})

test('forma 2: comissão e premiação saem do próprio valor simulado', () => {
  const r = simularGanhos(liquido, { percentual: 1.5, fator: 1 }, faixas)
  assert.equal(r.comissao, 2700)      // 180.000 x 1,5%
  assert.equal(r.premiacao, 1200)
  assert.equal(r.total, 3900)
})

test('premiação OTE é a mesma para o mesmo líquido, em forma 1 (no cheio) e em forma 2', () => {
  const forma1 = simularGanhos(cheio, { percentual: 1, fator: liquido / cheio }, faixas)
  const forma2 = simularGanhos(liquido, { percentual: 1, fator: 1 }, faixas)
  assert.equal(forma1.premiacao, forma2.premiacao)
})

test('sem regra: comissão fica null e o total é só a premiação', () => {
  const r = simularGanhos(liquido, { percentual: null, fator: 1 }, faixas)
  assert.equal(r.comissao, null)
  assert.equal(r.total, 1200)
})

test('sem venda: tudo zero, sem erro', () => {
  const r = simularGanhos(0, { percentual: 1, fator: 1 }, faixas)
  assert.deepEqual(r, { comissao: 0, premiacao: 0, total: 0 })
})

const base = { isVendedor: true, ligado: true, forma: 'forma_1' as const, cheio, liquido, regra: 1, doCadastro: 0.5 }

test('grupo com o simulador desligado, ou quem não é vendedor: não há simulador', () => {
  assert.equal(paramsDoSimulador({ ...base, ligado: false }), null)
  assert.equal(paramsDoSimulador({ ...base, isVendedor: false }), null)
})

test('forma 1 ligada: começa no cheio exato, OTE pelo líquido proporcional, % da regra', () => {
  assert.deepEqual(paramsDoSimulador(base), { valorInicial: cheio, percentual: 1, fatorPremiacao: liquido / cheio })
})

test('forma 2 ligada: começa no líquido, sem proporção, % da regra', () => {
  assert.deepEqual(paramsDoSimulador({ ...base, forma: 'forma_2', regra: 1.5 }), { valorInicial: liquido, percentual: 1.5, fatorPremiacao: 1 })
})

test('sem forma ligada: começa no líquido e usa o % do cadastro', () => {
  assert.deepEqual(paramsDoSimulador({ ...base, forma: 'sem_forma', regra: 1 }), { valorInicial: liquido, percentual: 0.5, fatorPremiacao: 1 })
})

test('forma 1 sem regra de moto própria: percentual null, para o componente mostrar "Sem regra"', () => {
  assert.equal(paramsDoSimulador({ ...base, regra: null })?.percentual, null)
})

test('aviso da próxima faixa: o limite é o do líquido, convertido para o valor cheio do slider', () => {
  // Fator 0,9: 150.000 cheio dá 135.000 de líquido, abaixo da faixa de 150.000. A próxima é a de 500, em 150.000/0,9.
  const aviso = proximaFaixaDoSimulador(150000, faixas, 0.9)
  assert.ok(aviso)
  assert.equal(aviso.premiacao, 500)
  assert.equal(aviso.faltam, 16666.67)
  // O que o aviso promete é o que a conta entrega: o valor com a diferença chega à faixa anunciada.
  const chegou = simularGanhos(150000 + aviso.faltam, { percentual: 1, fator: 0.9 }, faixas)
  assert.equal(chegou.premiacao, aviso.premiacao)
})

test('aviso da próxima faixa: sem fator (forma 2), a diferença é o próprio limite menos o valor', () => {
  assert.deepEqual(proximaFaixaDoSimulador(150000, faixas, 1), { faltam: 30000, premiacao: 1200 })
})

test('aviso da próxima faixa: acima da maior faixa, ou sem líquido, não há aviso', () => {
  assert.equal(proximaFaixaDoSimulador(200000, faixas, 1), null)
  assert.equal(proximaFaixaDoSimulador(150000, faixas, 0), null)
})
