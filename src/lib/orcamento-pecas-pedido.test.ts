// Pedido de gravação do orçamento: o que o servidor aceita do navegador (regra pura).
import test from 'node:test'
import assert from 'node:assert/strict'
import { lerReaisDigitados } from './itens-peca'
import { validarPedidoOrcamento, type PedidoOrcamento } from './orcamento-pecas-pedido'

const ID = '7b9e8f3a-1c2d-4e5f-8a9b-0c1d2e3f4a5b'
const gestor = { podeDefinirPreco: true }
const vendedor = { podeDefinirPreco: false }
const pedido = (itens: PedidoOrcamento['itens'], cliente = 'Maria'): PedidoOrcamento => ({ cliente, itens })
const erro = (r: ReturnType<typeof validarPedidoOrcamento>) => (r.ok ? null : r.erro)

test('pedido válido: cliente aparado, itens só com os campos conhecidos', () => {
  const r = validarPedidoOrcamento({ ...pedido([{ pecaId: ID, quantidade: 2, valorUnitario: 80, extra: 'x' } as never]), cliente: '  Maria  ' }, gestor)
  assert.deepEqual(r, { ok: true, pedido: { cliente: 'Maria', itens: [{ pecaId: ID, quantidade: 2, valorUnitario: 80 }] } })
})

test('cliente vazio ou só espaços vira null', () => {
  const r = validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1 }], '   '), gestor)
  assert.equal(r.ok && r.pedido.cliente, null)
})

test('vendedor: valorUnitario é descartado (mesmo inválido), não vira erro', () => {
  const r = validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1, valorUnitario: -5 }]), vendedor)
  assert.deepEqual(r, { ok: true, pedido: { cliente: 'Maria', itens: [{ pecaId: ID, quantidade: 1, valorUnitario: null }] } })
})

test('gestor: valor com 3 casas, negativo, acima do teto, NaN e Infinity são recusados; 0 e 2 casas passam', () => {
  for (const v of [80.005, -1, 1_000_000, NaN, Infinity]) {
    assert.equal(erro(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1, valorUnitario: v }]), gestor)), 'Valor unitário inválido', String(v))
  }
  for (const v of [0, 0.01, 80.5, 999_999.99]) {
    assert.equal(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1, valorUnitario: v }]), gestor).ok, true, String(v))
  }
})

test('valor que não é número é recusado para o gestor', () => {
  assert.equal(erro(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1, valorUnitario: '80' as never }]), gestor)), 'Valor unitário inválido')
})

test('quantidade: só inteiro de 1 a 9999', () => {
  for (const q of [0, -1, 1.5, 10_000, NaN, '2' as never]) {
    assert.equal(erro(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: q }]), gestor)), 'Quantidade inválida: use um número inteiro de 1 a 9999', String(q))
  }
  assert.equal(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 9999 }]), gestor).ok, true)
})

test('itens: de 1 a 100', () => {
  assert.equal(erro(validarPedidoOrcamento(pedido([]), gestor)), 'Adicione ao menos um item')
  const cem = Array.from({ length: 100 }, () => ({ pecaId: ID, quantidade: 1 }))
  assert.equal(validarPedidoOrcamento(pedido(cem), gestor).ok, true)
  assert.equal(erro(validarPedidoOrcamento(pedido([...cem, { pecaId: ID, quantidade: 1 }]), gestor)), 'Orçamento com itens demais (máximo 100)')
  assert.equal(erro(validarPedidoOrcamento({ cliente: 'x', itens: undefined as never }, gestor)), 'Adicione ao menos um item')
})

test('pecaId que não é uuid cai na mesma frase da peça inexistente', () => {
  assert.equal(erro(validarPedidoOrcamento(pedido([{ pecaId: 'abc', quantidade: 1 }]), gestor)), 'Peça não encontrada')
  assert.equal(erro(validarPedidoOrcamento(pedido([{ pecaId: 7 as never, quantidade: 1 }]), gestor)), 'Peça não encontrada')
})

test('nome do cliente: até 120 caracteres', () => {
  assert.equal(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1 }], 'a'.repeat(120)), gestor).ok, true)
  assert.equal(erro(validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1 }], 'a'.repeat(121)), gestor)), 'Nome do cliente muito longo (máximo 120 caracteres)')
  assert.equal(erro(validarPedidoOrcamento({ cliente: 5 as never, itens: [{ pecaId: ID, quantidade: 1 }] }, gestor)), 'Nome do cliente inválido')
})

test('todo valor que o campo de reais do diálogo produz (centavos, de 0,00 a 999.999,99) passa na validação do servidor', () => {
  // O CurrencyInput guarda `(centavos / 100).toFixed(2)` e o diálogo envia `lerReaisDigitados` disso: tela e servidor concordam.
  const centavosDoCampo = [...Array.from({ length: 100_000 }, (_, i) => i * 997), 99_999_999]
  for (const c of centavosDoCampo.filter(c => c <= 99_999_999)) {
    const v = lerReaisDigitados((c / 100).toFixed(2))
    const r = validarPedidoOrcamento(pedido([{ pecaId: ID, quantidade: 1, valorUnitario: v }]), gestor)
    assert.equal(r.ok, true, `${c} centavos virou ${v}: ${r.ok ? '' : r.erro}`)
  }
})
