// Comissão estimada da forma 2 (#513): o que a conciliação ainda não cobriu entra pela taxa de cartão da loja da venda (#882).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { estimarPeriodo, estimarVenda, notaDaEstimativa, pendentesDeCartao } from './comissao-estimada'
import type { TaxasVenda } from './preco-minimo'

const taxas = (over: Partial<TaxasVenda> = {}): TaxasVenda => ({
  taxasCartao: { '1': 0.03, '3': 0.05, '12': 0.1 },
  taxasDebito: { '1': 0.015 },
  taxasLink: {},
  taxasFinanciamento: {},
  ...over,
})

const semCobertura = (n: number) => Array.from({ length: n }, () => ({ coberto: 0 }))

test('crédito 1x com taxa de 3%: R$ 1.000 pendentes estimam R$ 30,00 de taxa', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], semCobertura(1))
  assert.deepEqual(estimarVenda(pendentes, taxas()), { desconto: 30, estimada: true, semTaxa: [] })
})

test('crédito em 12x usa a taxa da chave "12" (10%), não a de 1x', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 12 }], semCobertura(1))
  assert.equal(estimarVenda(pendentes, taxas()).desconto, 100)
})

test('débito usa a taxa de débito 1x', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_debito', valor: 1000 }], semCobertura(1))
  assert.equal(estimarVenda(pendentes, taxas()).desconto, 15)
})

test('PIX pendente não entra na estimativa: não é cartão', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'pix', valor: 1000 }], semCobertura(1))
  assert.deepEqual(pendentes, [])
  assert.deepEqual(estimarVenda(pendentes, taxas()), { desconto: 0, estimada: false, semTaxa: [] })
})

test('venda mista: só o cartão pendente estima; o PIX fica como está', () => {
  const pagamentos = [{ tipo: 'pix', valor: 500 }, { tipo: 'cartao_credito', valor: 500, parcelas: 3 }]
  const pendentes = pendentesDeCartao(pagamentos, semCobertura(2))
  assert.equal(estimarVenda(pendentes, taxas()).desconto, 25)
})

test('parte já coberta pela conciliação não entra: R$ 1.000 com R$ 400 cobertos estima sobre R$ 600', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], [{ coberto: 400 }])
  assert.deepEqual(pendentes, [{ tipo: 'cartao_credito', valor: 600, parcelas: 1 }])
  assert.equal(estimarVenda(pendentes, taxas()).desconto, 18)
})

test('cartão totalmente coberto: nada pendente, nenhuma venda estimada', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], [{ coberto: 1000 }])
  assert.deepEqual(estimarVenda(pendentes, taxas()), { desconto: 0, estimada: false, semTaxa: [] })
})

test('cartão sem número de parcelas (dado antigo) não é estimado: fica cheio, como hoje', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000 }], semCobertura(1))
  assert.deepEqual(estimarVenda(pendentes, taxas()), { desconto: 0, estimada: false, semTaxa: [] })
})

test('parcelas sem taxa cadastrada no grupo: sem desconto e a parcela aparece em semTaxa, sem zerar em silêncio', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 13 }], semCobertura(1))
  assert.deepEqual(estimarVenda(pendentes, taxas()), { desconto: 0, estimada: true, semTaxa: ['13 parcelas'] })
})

test('taxa cadastrada como 0 é taxa de 0%: não vai para semTaxa', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], semCobertura(1))
  assert.deepEqual(estimarVenda(pendentes, taxas({ taxasCartao: { '1': 0 } })), { desconto: 0, estimada: true, semTaxa: [] })
})

test('débito sem taxa cadastrada: aparece em semTaxa como débito', () => {
  const pendentes = pendentesDeCartao([{ tipo: 'cartao_debito', valor: 1000 }], semCobertura(1))
  assert.deepEqual(estimarVenda(pendentes, taxas({ taxasDebito: {} })).semTaxa, ['débito'])
})

test('período: só as vendas com cartão pendente contam como estimadas; a soma é a do desconto delas', () => {
  const vendas = [
    { pendentes: pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], semCobertura(1)), taxas: taxas() },
    { pendentes: pendentesDeCartao([{ tipo: 'pix', valor: 800 }], semCobertura(1)), taxas: taxas() },
  ]
  assert.deepEqual(estimarPeriodo(vendas), { desconto: 30, vendasPendentes: 1, semTaxa: [] })
})

test('período com taxas de lojas diferentes: cada venda desconta pela taxa da sua loja, e a taxa que falta numa loja não vem de outra', () => {
  const cartao1x = pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], semCobertura(1))
  const vendas = [
    { pendentes: cartao1x, taxas: taxas({ taxasCartao: { '1': 0.03 } }) },
    { pendentes: cartao1x, taxas: taxas({ taxasCartao: { '1': 0.1 } }) },
    { pendentes: cartao1x, taxas: taxas({ taxasCartao: {} }) },
  ]
  assert.deepEqual(estimarPeriodo(vendas), { desconto: 130, vendasPendentes: 3, semTaxa: ['1 parcela'] })
})

test('período sem nenhuma venda pendente: zero, sem nota', () => {
  const e = estimarPeriodo([])
  assert.deepEqual(e, { desconto: 0, vendasPendentes: 0, semTaxa: [] })
  assert.equal(notaDaEstimativa(e), null)
})

test('nota com 1 venda: singular', () => {
  const e = estimarPeriodo([{ pendentes: pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], semCobertura(1)), taxas: taxas() }])
  assert.equal(notaDaEstimativa(e), 'Taxa de cartão estimada em 1 venda ainda não conciliada.')
})

test('nota com 2 vendas: plural', () => {
  const venda = { pendentes: pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 1 }], semCobertura(1)), taxas: taxas() }
  assert.equal(notaDaEstimativa(estimarPeriodo([venda, venda])), 'Taxa de cartão estimada em 2 vendas ainda não conciliadas.')
})

test('nota junta a taxa não cadastrada, para o vendedor saber por que a conta é só parcial', () => {
  const e = estimarPeriodo([{ pendentes: pendentesDeCartao([{ tipo: 'cartao_credito', valor: 1000, parcelas: 13 }], semCobertura(1)), taxas: taxas() }])
  assert.equal(notaDaEstimativa(e), 'Taxa de cartão estimada em 1 venda ainda não conciliada. Taxa não cadastrada para 13 parcelas; essas vendas ficam pelo valor cheio.')
})

test('link de pagamento entra na estimativa pela taxa de link do grupo, e não pela de cartão', () => {
  const link = [{ tipo: 'link_pagamento', valor: 1000, parcelas: 1 }]
  assert.deepEqual(pendentesDeCartao(link, [{ coberto: 0 }]), link)
  assert.deepEqual(estimarVenda(link, taxas({ taxasLink: { '1': 0.05 } })), { desconto: 50, estimada: true, semTaxa: [] })
})

test('nota: débito e parcela sem taxa aparecem na mesma frase, e as vendas dizem que ficam pelo valor cheio', () => {
  const e = { desconto: 0, vendasPendentes: 2, semTaxa: ['débito', '13 parcelas'] }
  assert.equal(notaDaEstimativa(e), 'Taxa de cartão estimada em 2 vendas ainda não conciliadas. Taxa não cadastrada para débito e 13 parcelas; essas vendas ficam pelo valor cheio.')
})
