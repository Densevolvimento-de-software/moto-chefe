// Valor do item e pagamentos editados só na nota (#1037): a leitura do pedido e o que muda em relação à venda.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lerValores, mudancasDosValores } from './valores-da-nota'

const pix = (valor: unknown) => ({ tipo: 'pix', valor })
const dinheiro = (valor: unknown) => ({ tipo: 'dinheiro', valor })
const VENDA = { valor: 1000, pagamentos: [{ tipo: 'dinheiro', valor: 1000 }] }
const EDITADA = { valor: 800, pagamentos: [{ tipo: 'pix', valor: 500 }, { tipo: 'dinheiro', valor: 300 }] }
const erroDa = (entrada: unknown) => {
  const r = lerValores(entrada)
  return r.ok ? null : r.erro
}

test('sem pedido não há valores; o par válido volta como veio', () => {
  assert.deepEqual(lerValores(undefined), { ok: true, valores: null })
  assert.deepEqual(lerValores(null), { ok: true, valores: null })
  assert.deepEqual(lerValores(EDITADA), { ok: true, valores: EDITADA })
})

test('só tipo e valor passam: campo a mais no par ou no pagamento fica de fora (cenário 9)', () => {
  const forjada = {
    valor: 800, lojaId: 'outra', vendaId: 'outra',
    pagamentos: [{ ...pix(500), descricao: 'x', operadora: 'y', parcelas: 12 }, { ...dinheiro(300), lojaId: 'z' }],
  }
  assert.deepEqual(lerValores(forjada), { ok: true, valores: EDITADA })
})

test('0,10 + 0,20 fecha 0,30: a soma se compara em centavos (cenário 10)', () => {
  const r = lerValores({ valor: 0.3, pagamentos: [pix(0.1), dinheiro(0.2)] })
  assert.deepEqual(r, { ok: true, valores: { valor: 0.3, pagamentos: [{ tipo: 'pix', valor: 0.1 }, { tipo: 'dinheiro', valor: 0.2 }] } })
})

test('soma 1 centavo a menos, 1 a mais e 100 a menos recusa dizendo a soma e o valor da nota (cenário 7)', () => {
  for (const [segundo, soma] of [[299.99, '799,99'], [300.01, '800,01'], [200, '700,00']] as const) {
    assert.equal(erroDa({ valor: 800, pagamentos: [pix(500), dinheiro(segundo)] }),
      `Os pagamentos somam R$\u00a0${soma} e o valor da nota é R$\u00a0800,00`)
  }
})

const VALOR_INVALIDO = 'O valor da nota precisa ser maior que zero, com no máximo 2 casas'
const PAGAMENTO_INVALIDO = 'Cada pagamento precisa ser maior que zero, com no máximo 2 casas'
const FORMA_INVALIDA = 'Forma de pagamento inválida'
const SEM_FORMA = 'Informe ao menos uma forma de pagamento'

test('valor zero, negativo, com fração de centavo, NaN, texto ou infinito recusa (cenário 8)', () => {
  for (const valor of [0, -1, 0.001, 1e-9, NaN, Infinity, '800', null, undefined]) {
    assert.equal(erroDa({ valor, pagamentos: [pix(800)] }), VALOR_INVALIDO, String(valor))
  }
})

test('pagamento zero, negativo ou inválido, lista vazia e forma desconhecida recusam (cenário 8)', () => {
  for (const valor of [0, -300, 0.001, 1e-9, NaN, Infinity, '300']) {
    assert.equal(erroDa({ valor: 800, pagamentos: [pix(800), dinheiro(valor)] }), PAGAMENTO_INVALIDO, String(valor))
  }
  for (const pagamentos of [[], undefined, 'pix', {}]) {
    assert.equal(erroDa({ valor: 800, pagamentos }), SEM_FORMA, JSON.stringify(pagamentos))
  }
  for (const pagamento of [{ tipo: 'boleto', valor: 800 }, { tipo: 'constructor', valor: 800 }, { tipo: '__proto__', valor: 800 }, { valor: 800 }, null, 'pix', []]) {
    assert.equal(erroDa({ valor: 800, pagamentos: [pagamento] }), FORMA_INVALIDA, JSON.stringify(pagamento))
  }
})

test('o pedido que não é objeto recusa (cenário 8)', () => {
  for (const entrada of ['800', 800, [], true]) {
    assert.equal(erroDa(entrada), 'Valor e pagamentos da nota inválidos', JSON.stringify(entrada))
  }
})

test('o registro traz só o que mudou: valor e pagamentos, ou só os pagamentos (cenários 6 e 15)', () => {
  assert.deepEqual(mudancasDosValores(VENDA, EDITADA), [
    { campo: 'valor', de: '1000', para: '800' },
    { campo: 'pagamentos', de: 'Dinheiro R$ 1.000,00', para: 'PIX R$ 500,00 + Dinheiro R$ 300,00' },
  ])
  assert.deepEqual(mudancasDosValores(VENDA, { valor: 1000, pagamentos: [{ tipo: 'pix', valor: 1000 }] }), [
    { campo: 'pagamentos', de: 'Dinheiro R$ 1.000,00', para: 'PIX R$ 1.000,00' },
  ])
})

test('igual à venda não é mudança: a ordem das formas e os dados da maquininha não contam (cenário 3)', () => {
  const venda = { valor: 800, pagamentos: [{ tipo: 'dinheiro', valor: 300 }, { tipo: 'pix', valor: 500, operadora: 'x', parcelas: 1 }] }
  assert.deepEqual(mudancasDosValores(venda, EDITADA), [])
  assert.deepEqual(mudancasDosValores(VENDA, null), [])
})

test('formas repetidas contam uma a uma: duas de 500 não são uma de 1000', () => {
  const dividida = { valor: 1000, pagamentos: [{ tipo: 'pix', valor: 500 }, { tipo: 'pix', valor: 500 }] }
  assert.deepEqual(mudancasDosValores(dividida, { valor: 1000, pagamentos: [{ tipo: 'pix', valor: 1000 }] }), [
    { campo: 'pagamentos', de: 'PIX R$ 500,00 + PIX R$ 500,00', para: 'PIX R$ 1.000,00' },
  ])
})
