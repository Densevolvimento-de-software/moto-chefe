// Lógica das linhas de item de peça (diálogo de venda). Refatoração sem mudança de comportamento:
// estes testes descrevem o que o diálogo de venda já fazia antes de a lógica sair dele.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  estoqueInsuficiente, linhasValidas, novaLinha, lerReaisDigitados, pecasComSaldoDaLoja, precoAjustado, precoDaLinha,
  subtotalDaLinha, totalDosItens, type ItemLinha,
} from './itens-peca'

const retrovisor = { valor: '50.00', quantidadeEstoque: 5 }
const linha = (campos: Partial<ItemLinha> = {}): ItemLinha => ({ id: 'a', pecaId: 'p-1', quantidade: '1', valor: '', ...campos })

test('lerReaisDigitados lê formato brasileiro, ponto decimal e texto vazio ou ilegível', () => {
  assert.equal(lerReaisDigitados('1.234,50'), 1234.5)
  assert.equal(lerReaisDigitados('50,5'), 50.5)
  assert.equal(lerReaisDigitados('1234.5'), 1234.5)
  assert.equal(lerReaisDigitados(''), 0)
  assert.equal(lerReaisDigitados('abc'), 0)
})

test('valor vazio usa o preço do catálogo; valor digitado vence o catálogo', () => {
  assert.equal(precoDaLinha(linha(), retrovisor), 50)
  assert.equal(precoDaLinha(linha({ valor: '40,00' }), retrovisor), 40)
  assert.equal(precoDaLinha(linha({ valor: '   ' }), retrovisor), 50)
})

test('linha sem peça escolhida custa zero', () => {
  assert.equal(precoDaLinha(linha({ pecaId: '' }), undefined), 0)
  assert.equal(subtotalDaLinha(linha({ pecaId: '', quantidade: '3' }), undefined), 0)
})

test('subtotal é preço x quantidade; quantidade ilegível conta 0', () => {
  assert.equal(subtotalDaLinha(linha({ quantidade: '3' }), retrovisor), 150)
  assert.equal(subtotalDaLinha(linha({ quantidade: '' }), retrovisor), 0)
})

test('total soma o subtotal de cada linha pela peça dela', () => {
  const pecas = new Map([['p-1', retrovisor], ['p-2', { valor: '10.50', quantidadeEstoque: 0 }]])
  const itens = [linha({ quantidade: '2' }), linha({ id: 'b', pecaId: 'p-2', quantidade: '3' }), linha({ id: 'c', pecaId: 'p-x', quantidade: '9' })]
  assert.equal(totalDosItens(itens, pecas), 100 + 31.5)
})

test('estoque insuficiente só quando a quantidade passa do saldo', () => {
  assert.equal(estoqueInsuficiente(linha({ quantidade: '5' }), retrovisor), false)
  assert.equal(estoqueInsuficiente(linha({ quantidade: '6' }), retrovisor), true)
  assert.equal(estoqueInsuficiente(linha(), undefined), false)
})

test('preço ajustado: só quando o valor digitado difere do catálogo por mais de meio centavo', () => {
  assert.equal(precoAjustado(linha(), retrovisor), false)
  assert.equal(precoAjustado(linha({ valor: '50,00' }), retrovisor), false)
  assert.equal(precoAjustado(linha({ valor: '45,00' }), retrovisor), true)
  assert.equal(precoAjustado(linha({ valor: '45,00' }), undefined), false)
})

test('linhas válidas têm peça e quantidade positiva', () => {
  const itens = [linha(), linha({ id: 'b', pecaId: '' }), linha({ id: 'c', quantidade: '0' }), linha({ id: 'd', quantidade: 'x' })]
  assert.deepEqual(linhasValidas(itens).map(i => i.id), ['a'])
})

test('linha nova nasce vazia, com quantidade 1 e id próprio', () => {
  const a = novaLinha()
  assert.deepEqual({ ...a, id: '' }, { id: '', pecaId: '', quantidade: '1', valor: '' })
  assert.notEqual(a.id, novaLinha().id)
  assert.equal(novaLinha('fixo').id, 'fixo')
})

test('saldo mostrado é o da loja da venda, mesmo com saldo maior em outra loja', () => {
  const pecas = [{ id: 'p-1', nome: 'Retrovisor', valor: '50.00' }]
  const saldos = [{ lojaId: 'l-londrina', pecaId: 'p-1', quantidade: 6 }, { lojaId: 'l-maringa', pecaId: 'p-1', quantidade: 2 }]
  assert.equal(pecasComSaldoDaLoja(pecas, saldos, 'l-maringa')[0].quantidadeEstoque, 2)
})

test('peça sem linha de saldo na loja da venda fica com zero, mesmo com saldo em outra loja', () => {
  const pecas = [{ id: 'p-1', nome: 'Retrovisor', valor: '50.00' }]
  const saldos = [{ lojaId: 'l-londrina', pecaId: 'p-1', quantidade: 6 }]
  assert.equal(pecasComSaldoDaLoja(pecas, saldos, 'l-maringa')[0].quantidadeEstoque, 0)
})

test('a mesma peça aparece uma vez, mesmo vinda duas vezes (página e cadastro no diálogo)', () => {
  const pecas = [{ id: 'p-1', nome: 'Retrovisor', valor: '50.00' }, { id: 'p-1', nome: 'Retrovisor', valor: '50.00' }]
  assert.deepEqual(pecasComSaldoDaLoja(pecas, [], 'l-maringa').map(p => p.id), ['p-1'])
})
