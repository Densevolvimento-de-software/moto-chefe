// Regra pura da leitura do Open Finance por conta (#634): o que a resposta do mcp.ai vira e quem sumiu dela.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ContaDaUrl } from './mcpai'
import { contasSumidas, linhasDaLeitura, type LinhaLida } from './open-finance-leitura'

const banco = (o: Partial<ContaDaUrl> = {}): ContaDaUrl =>
  ({ id: 'b1', tipo: 'BANK', item_id: 'cx1', subtype: 'CHECKING_ACCOUNT', bank: 'Banco A', number: '12345-6', taxNumber: '11111111111111', ...o })
const cartao = (o: Partial<ContaDaUrl> = {}): ContaDaUrl =>
  ({ id: 'c1', tipo: 'CREDIT', item_id: 'cx1', subtype: 'CREDIT_CARD', bank: 'Banco A', number: '4000', ...o })

const lida = (contas: ContaDaUrl[]): LinhaLida[] => {
  const r = linhasDaLeitura(contas)
  assert.equal(r.situacao, 'lida')
  return r.situacao === 'lida' ? r.linhas : []
}

test('tipo: lista CREDIT é cartão, BANK com SAVINGS_ACCOUNT é poupança, o resto é corrente', () => {
  const linhas = lida([
    banco({ id: 'b1' }),
    banco({ id: 'b2', subtype: 'SAVINGS_ACCOUNT' }),
    banco({ id: 'b3', subtype: undefined }),
    cartao({ id: 'c1' }),
  ])
  assert.deepEqual(linhas.map(l => [l.contaMcpai, l.tipo]), [['b1', 'corrente'], ['b2', 'poupanca'], ['b3', 'corrente'], ['c1', 'cartao']])
})

test('banco: bank, depois name; o marketingName (agência e conta) não entra', () => {
  const linhas = lida([
    banco({ id: 'b1', bank: 'Banco A', name: 'Outro' }),
    banco({ id: 'b2', bank: null, name: 'Conta Corrente PJ', marketingName: 'Agência: 1 | Conta: 2' }),
    banco({ id: 'b3', bank: null, name: null, marketingName: 'Agência: 1 | Conta: 2' }),
  ])
  assert.deepEqual(linhas.map(l => l.banco), ['Banco A', 'Conta Corrente PJ', 'Banco não informado'])
})

test('final: os 4 últimos dígitos do número, nunca o número inteiro; sem dígitos fica vazio', () => {
  const linhas = lida([
    banco({ id: 'b1', number: '12345-6' }),
    banco({ id: 'b2', number: '98' }),
    banco({ id: 'b3', number: 'sem numero' }),
    banco({ id: 'b4', number: undefined as unknown as string }),
  ])
  assert.deepEqual(linhas.map(l => l.final), ['3456', '98', null, null])
})

test('titular da conta bancária: só os dígitos de um CPF ou CNPJ; com 10 dígitos ou ausente fica vazio', () => {
  const linhas = lida([
    banco({ id: 'b1', taxNumber: '11.111.111/1111-11' }),
    banco({ id: 'b2', taxNumber: '333.333.333-33' }),
    banco({ id: 'b3', taxNumber: '0000000000' }),
    banco({ id: 'b4', taxNumber: undefined }),
  ])
  assert.deepEqual(linhas.map(l => l.titularDocumento), ['11111111111111', '33333333333', null, null])
})

test('cartão herda o titular da conexão; com dois titulares na conexão, ou sem conexão, fica vazio', () => {
  const linhas = lida([
    banco({ id: 'b1', item_id: 'cx1', taxNumber: '11111111111111' }),
    banco({ id: 'b2', item_id: 'cx1', taxNumber: '11.111.111/1111-11' }),
    banco({ id: 'b3', item_id: 'cx2', taxNumber: '11111111111111' }),
    banco({ id: 'b4', item_id: 'cx2', taxNumber: '22222222222222' }),
    cartao({ id: 'c1', item_id: 'cx1' }),
    cartao({ id: 'c2', item_id: 'cx2' }),
    cartao({ id: 'c3', item_id: 'cx3' }),
    cartao({ id: 'c4', item_id: undefined }),
  ])
  assert.deepEqual(
    linhas.filter(l => l.tipo === 'cartao').map(l => [l.contaMcpai, l.titularDocumento]),
    [['c1', '11111111111111'], ['c2', null], ['c3', null], ['c4', null]],
  )
})

test('titular em conflito: só o cartão cuja conexão tem dois titulares; sem titular na conexão é só "não informado"', () => {
  const linhas = lida([
    banco({ id: 'b1', item_id: 'cx1', taxNumber: '11111111111111' }),
    banco({ id: 'b2', item_id: 'cx1', taxNumber: '22222222222222' }),
    banco({ id: 'b3', item_id: 'cx2', taxNumber: '11111111111111' }),
    banco({ id: 'b4', item_id: 'cx3', taxNumber: undefined }),
    cartao({ id: 'c1', item_id: 'cx1' }),
    cartao({ id: 'c2', item_id: 'cx2' }),
    cartao({ id: 'c3', item_id: 'cx3' }),
    cartao({ id: 'c4', item_id: 'cx4' }),
  ])
  assert.deepEqual(
    linhas.map(l => [l.contaMcpai, l.titularDocumento, l.titularEmConflito]),
    [
      ['b1', '11111111111111', false], ['b2', '22222222222222', false], ['b3', '11111111111111', false], ['b4', null, false],
      ['c1', null, true], ['c2', '11111111111111', false], ['c3', null, false], ['c4', null, false],
    ],
  )
})

test('conexão: o item_id do mcp.ai vai em cada linha, do banco e do cartão; ausente ou vazio fica sem conexão', () => {
  const linhas = lida([
    banco({ id: 'b1', item_id: 'cx1' }),
    banco({ id: 'b2', item_id: undefined }),
    banco({ id: 'b3', item_id: '' }),
    cartao({ id: 'c1', item_id: 'cx2' }),
  ])
  assert.deepEqual(linhas.map(l => [l.contaMcpai, l.itemMcpai]), [['b1', 'cx1'], ['b2', null], ['b3', null], ['c1', 'cx2']])
})

test('conta repetida na resposta vira uma linha só, a primeira', () => {
  const linhas = lida([banco({ id: 'b1', bank: 'Primeiro' }), banco({ id: 'b2' }), banco({ id: 'b1', bank: 'Repetida' })])
  assert.deepEqual(linhas.map(l => [l.contaMcpai, l.banco]), [['b1', 'Primeiro'], ['b2', 'Banco A']])
})

test('conta sem id, com id vazio ou com espaço (inclusive tab e quebra de linha) invalida a leitura inteira', () => {
  for (const id of [undefined, '', ' ', 'b 1', 'b\t1', 'b1\n', 7 as unknown as string]) {
    assert.deepEqual(linhasDaLeitura([banco({ id: 'b0' }), banco({ id: id as string })]), { situacao: 'invalida' }, String(id))
  }
})

test('resposta sem nenhuma conta bancária é "sem contas", com ou sem cartão', () => {
  assert.deepEqual(linhasDaLeitura([]), { situacao: 'sem_contas' })
  assert.deepEqual(linhasDaLeitura([cartao()]), { situacao: 'sem_contas' })
  assert.equal(linhasDaLeitura([cartao(), banco()]).situacao, 'lida')
})

test('sumidas: guardada que não veio e ainda não estava marcada; a já marcada e a que veio ficam de fora', () => {
  const linhas = lida([banco({ id: 'b1' }), banco({ id: 'b2' })])
  const guardadas = [
    { contaMcpai: 'b1', ausenteDesde: null },
    { contaMcpai: 'b3', ausenteDesde: null },
    { contaMcpai: 'b4', ausenteDesde: new Date('2026-12-01T10:00:00Z') },
  ]
  assert.deepEqual(contasSumidas(guardadas, linhas), ['b3'])
})
