import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { lojasVisiveis, numeroDaBusca, textoDoPrazo, textoDoPrazoEm, TAMANHO_PAGINA_ORCAMENTOS } from './orcamento-pecas-lista'

describe('textoDoPrazo', () => {
  test('mostra quantos dias faltam e troca o último dia por "hoje" e o penúltimo por "amanhã"', () => {
    assert.equal(textoDoPrazo(7), 'Some em 7 dias')
    assert.equal(textoDoPrazo(1), 'Some amanhã')
    assert.equal(textoDoPrazo(0), 'Some hoje')
  })

  test('um orçamento que já passou do prazo não tem texto de prazo', () => {
    assert.equal(textoDoPrazo(-1), null)
  })
})

describe('textoDoPrazoEm (dia de Brasília, não UTC)', () => {
  // Alteração às 23h50 de 1/12 em Brasília (02h50 UTC de 2/12). Em UTC o dia seria 2/12.
  const alteradoEm = new Date('2026-12-02T02:50:00Z')

  test('no dia 8 de manhã ainda está no último dia', () => {
    assert.equal(textoDoPrazoEm(alteradoEm, '2026-12-08'), 'Some hoje')
  })

  test('no dia 9 já saiu do sistema', () => {
    assert.equal(textoDoPrazoEm(alteradoEm, '2026-12-09'), null)
  })
})

describe('numeroDaBusca', () => {
  test('reconhece o número com ou sem "#", "nº" ou "n"', () => {
    assert.equal(numeroDaBusca('148'), 148)
    assert.equal(numeroDaBusca('#148'), 148)
    assert.equal(numeroDaBusca('nº 148'), 148)
    assert.equal(numeroDaBusca('Nº 148'), 148)
    assert.equal(numeroDaBusca(' n 148 '), 148)
  })

  test('texto que não é número não vira busca por número', () => {
    assert.equal(numeroDaBusca('João'), null)
    assert.equal(numeroDaBusca('1a'), null)
    assert.equal(numeroDaBusca(''), null)
    assert.equal(numeroDaBusca('0'), null)
  })

  test('número acima do que a coluna integer aceita vira busca por nome, não por número', () => {
    assert.equal(numeroDaBusca('2147483647'), 2147483647)
    assert.equal(numeroDaBusca('2147483648'), null)
    assert.equal(numeroDaBusca('99999999999'), null)
  })
})

describe('lojasVisiveis', () => {
  const doGrupo = ['L1', 'L2']

  test('admin_geral e admin_socio veem todas as lojas do grupo', () => {
    assert.deepEqual(lojasVisiveis(true, null, doGrupo), ['L1', 'L2'])
  })

  test('aux_adm e vendedor veem só a própria loja', () => {
    assert.deepEqual(lojasVisiveis(false, 'L2', doGrupo), ['L2'])
  })

  test('usuário sem loja ou com loja fora do grupo não vê nenhuma', () => {
    assert.deepEqual(lojasVisiveis(false, null, doGrupo), [])
    assert.deepEqual(lojasVisiveis(false, 'L9', doGrupo), [])
  })
})

describe('TAMANHO_PAGINA_ORCAMENTOS', () => {
  test('são 15 orçamentos por página (protótipo A aprovado)', () => {
    assert.equal(TAMANHO_PAGINA_ORCAMENTOS, 15)
  })
})
