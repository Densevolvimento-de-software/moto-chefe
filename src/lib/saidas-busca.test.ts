import { test } from 'node:test'
import assert from 'node:assert/strict'
import { filtrarSaidas, type SaidaFiltravel, type StatusFiltro } from './saidas-busca'

const saida = (id: string, extra: Partial<SaidaFiltravel> = {}) =>
  ({ id, despesaId: null, favorecidoNome: null, descricao: null, observacao: null, categoria: null, ...extra })
const lista = [
  saida('consorcio', { observacao: 'Consórcio 1/10', despesaId: 'd1', categoria: 'Financiamento' }),
  saida('energia', { favorecidoNome: 'ENERGISA SUL', descricao: 'PAGAMENTO FATURA' }),
  saida('pix', { descricao: 'PIX ENVIADO', favorecidoNome: 'Maria Souza' }),
  saida('agua', { categoria: 'Água', despesaId: 'd2' }),
  saida('vazia'),
]
const ids = (status: StatusFiltro, busca: string) => filtrarSaidas(lista, status, busca).map(s => s.id)

test('busca por trecho do favorecido, da descrição do extrato, da observação e da categoria, sem acento e sem caixa', () => {
  assert.deepEqual(ids('todas', 'consorcio'), ['consorcio'])
  assert.deepEqual(ids('todas', 'energisa'), ['energia'])
  assert.deepEqual(ids('todas', 'pix env'), ['pix'])
  assert.deepEqual(ids('todas', 'AGUA'), ['agua'])
})

test('busca vazia ou só com espaços devolve a lista inteira do status', () => {
  assert.equal(ids('todas', '').length, 5)
  assert.equal(ids('todas', '   ').length, 5)
  assert.deepEqual(ids('lancadas', ''), ['consorcio', 'agua'])
})

test('a busca combina com o status', () => {
  assert.deepEqual(ids('lancadas', 'consorcio'), ['consorcio'])
  assert.deepEqual(ids('pendentes', 'consorcio'), [])
  assert.deepEqual(ids('pendentes', 'energisa'), ['energia'])
})

test('campo nulo não quebra a busca nem casa com ela', () => {
  assert.deepEqual(ids('todas', 'xyz'), [])
  assert.doesNotThrow(() => filtrarSaidas([saida('s')], 'todas', 'qualquer'))
})
