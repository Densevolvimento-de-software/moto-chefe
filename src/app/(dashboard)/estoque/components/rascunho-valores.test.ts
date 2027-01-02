import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lerValores } from '@/lib/notagateway/valores-da-nota'
import { comMaisUmPagamento, comPagamento, comValor, FORMAS_DA_NOTA, lerRascunhoDosValores, rascunhoDosValores, semPagamento } from './rascunho-valores'

// Dados fictícios: venda de R$ 1.000 em duas formas.
const VENDA = { valor: 1000, pagamentos: [{ tipo: 'pix', valor: 600 }, { tipo: 'dinheiro', valor: 400 }] }
const UMA_FORMA = { valor: 1000, pagamentos: [{ tipo: 'pix', valor: 1000 }] }

// O `toLocaleString` usa espaço não separável depois do R$.
const limpo = (t: string | null) => t?.replace(/\s/g, ' ') ?? null

test('sem nada digitado a nota é a da venda: nada mudou, nada vai no pedido e nada bloqueia', () => {
  const l = lerRascunhoDosValores(null, VENDA)
  assert.deepEqual(l.tela, { valor: '1000.00', pagamentos: [{ tipo: 'pix', valor: '600.00' }, { tipo: 'dinheiro', valor: '400.00' }] })
  assert.deepEqual([l.valor, l.mudancas, l.erro, l.envio], [1000, [], null, undefined])
})

test('o que a tela envia é o que o servidor lê: mesmo par, e a soma fecha no centavo', () => {
  const digitado = comPagamento(comValor(rascunhoDosValores(VENDA), '800.00'), 0, { valor: '400.00' })
  const l = lerRascunhoDosValores(digitado, VENDA)
  assert.deepEqual(l.envio, { valor: 800, pagamentos: [{ tipo: 'pix', valor: 400 }, { tipo: 'dinheiro', valor: 400 }] })
  assert.deepEqual(lerValores(l.envio), { ok: true, valores: l.envio })
  assert.deepEqual([l.valor, l.erro, l.mudancas.map(m => m.campo)], [800, null, ['valor', 'pagamentos']])
})

test('voltar a digitar o que a venda tem não é edição: nada vai no pedido', () => {
  const digitado = comValor(comValor(rascunhoDosValores(UMA_FORMA), '800.00'), '1000.00')
  const l = lerRascunhoDosValores(digitado, UMA_FORMA)
  assert.deepEqual([l.mudancas, l.envio, l.erro], [[], undefined, null])
})

test('soma que não fecha: a frase diz quanto falta ou sobra e nada vai no pedido', () => {
  const sobra = lerRascunhoDosValores(comValor(rascunhoDosValores(VENDA), '800.00'), VENDA)
  assert.equal(limpo(sobra.erro), 'Acerte os pagamentos na aba Venda: sobram R$ 200,00.')
  assert.deepEqual([sobra.falta, sobra.envio], [-20000, undefined])
  const falta = lerRascunhoDosValores(comValor(rascunhoDosValores(VENDA), '1000.01'), VENDA)
  assert.equal(limpo(falta.erro), 'Acerte os pagamentos na aba Venda: faltam R$ 0,01.')
  assert.equal(falta.envio, undefined)
})

test('valor apagado ou zero, e pagamento sem valor: a frase aponta o campo', () => {
  assert.equal(lerRascunhoDosValores(comValor(rascunhoDosValores(VENDA), ''), VENDA).erro, 'Informe o valor da nota na aba Venda.')
  assert.equal(lerRascunhoDosValores(comValor(rascunhoDosValores(VENDA), '0.00'), VENDA).erro, 'Informe o valor da nota na aba Venda.')
  const semValor = comPagamento(rascunhoDosValores(VENDA), 1, { valor: '' })
  assert.equal(lerRascunhoDosValores(semValor, VENDA).erro, 'Informe o valor de cada pagamento na aba Venda.')
})

test('com uma forma só o pagamento acompanha o valor, e a forma trocada mantém o valor da nota', () => {
  assert.deepEqual(comValor(rascunhoDosValores(UMA_FORMA), '750.00').pagamentos, [{ tipo: 'pix', valor: '750.00' }])
  const trocada = comPagamento(comValor(rascunhoDosValores(UMA_FORMA), '750.00'), 0, { tipo: 'dinheiro' })
  assert.deepEqual(trocada.pagamentos, [{ tipo: 'dinheiro', valor: '750.00' }])
  // Com duas formas cada uma guarda o seu.
  assert.deepEqual(comValor(rascunhoDosValores(VENDA), '750.00').pagamentos, rascunhoDosValores(VENDA).pagamentos)
})

test('incluir põe a primeira forma livre com o que falta; tirar até sobrar uma faz ela acompanhar o valor', () => {
  const comFalta = comValor(rascunhoDosValores(VENDA), '1100.00')
  const incluida = comMaisUmPagamento(comFalta, 10000)
  assert.deepEqual(incluida.pagamentos[2], { tipo: 'cartao_credito', valor: '100.00' })
  assert.equal(comMaisUmPagamento(comFalta, -500).pagamentos[2].valor, '', 'sobrando não há o que pôr')
  assert.deepEqual(semPagamento(comFalta, 1).pagamentos, [{ tipo: 'pix', valor: '1100.00' }])
})

test('forma da venda que a nota não aceita: só bloqueia quando há edição, e a frase pede para trocar', () => {
  const venda = { valor: 1000, pagamentos: [{ tipo: 'nao_informado', valor: 1000 }] }
  assert.equal(lerRascunhoDosValores(null, venda).erro, null, 'sem edição a nota sai como hoje')
  const editada = comValor(rascunhoDosValores(venda), '900.00')
  assert.equal(lerRascunhoDosValores(editada, venda).erro, 'Troque a forma de pagamento na aba Venda: a nota não aceita uma das formas.')
  assert.equal(lerRascunhoDosValores(comPagamento(editada, 0, { tipo: 'pix' }), venda).erro, null)
})

test('as formas oferecidas são as que a nota aceita, com o nome que o app usa', () => {
  assert.deepEqual(FORMAS_DA_NOTA, ['pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'financiamento', 'link_pagamento', 'transferencia'])
})
