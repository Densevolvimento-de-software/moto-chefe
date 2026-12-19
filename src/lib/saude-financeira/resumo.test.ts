import { test } from 'node:test'
import assert from 'node:assert/strict'
import { centavos } from '@/lib/centavos'
import { resumirSaudeFinanceira, type AdesaoLida, type CobrancaLida, type LojaLida } from './resumo'

// Dia 19/12/2026 em Brasília: competência dez/2026.
const HOJE = '2026-12-19'

const loja = (id: string, o: Partial<LojaLida> = {}): LojaLida => ({
  id, nome: `Loja ${id}`, tipo: 'loja', isento: false, teve_primeiro_acesso: true, tem_ficha: true, tem_valor: true, elegivel: true, ...o,
})
const cobranca = (lojaId: string, o: Partial<CobrancaLida> = {}): CobrancaLida => ({
  loja_id: lojaId, status: 'aberta', vencimento: '2026-12-25', valor: '499.00', taxa_implantacao: '0.00', acrescimo: '0.00', ...o,
})
const adesao = (lojaId: string, o: Partial<AdesaoLida> = {}): AdesaoLida => ({
  loja_id: lojaId, status: 'aberta', valor: '399.00', pago_em: null, ...o,
})
const resumir = (lojas: LojaLida[], cobrancas: CobrancaLida[] = [], adesoes: AdesaoLida[] = []) =>
  resumirSaudeFinanceira({ lojas, cobrancas, adesoes }, HOJE)

test('situação da loja: conta ativas (sem o CD), CD, isentas, elegíveis e cada pendência, cada loja numa só', () => {
  const r = resumir([
    loja('e1'), loja('e2'),
    loja('cd', { tipo: 'cd', elegivel: false, tem_ficha: false, tem_valor: false }),
    loja('isenta', { elegivel: false, isento: true, tem_ficha: false, tem_valor: false }),
    loja('sf', { elegivel: false, tem_ficha: false, tem_valor: false }),
    loja('sv', { elegivel: false, tem_valor: false }),
    loja('sa', { elegivel: false, teve_primeiro_acesso: false }),
  ])
  assert.deepEqual(r.lojas, { ativas: 6, cds: 1, isentas: 1, elegiveis: 2, semFicha: 1, semValor: 1, semPrimeiroAcesso: 1, outros: 0, pendentes: 3 })
})

test('loja não elegível sem motivo conhecido (o critério do cron mudou) conta em "outros" e em pendentes, sem derrubar o resumo', () => {
  const r = resumir([loja('a'), loja('x', { elegivel: false })])
  assert.deepEqual(r.lojas, { ativas: 2, cds: 0, isentas: 0, elegiveis: 1, semFicha: 0, semValor: 0, semPrimeiroAcesso: 0, outros: 1, pendentes: 1 })
  assert.deepEqual(r.tabela.map(l => l.lojaId), ['a'])
})

test('estado da cobrança: paga, a vencer (vence hoje ainda é a vencer) e vencida (venceu ontem)', () => {
  const r = resumir(
    [loja('a'), loja('b'), loja('c')],
    [
      cobranca('a', { status: 'paga', vencimento: '2026-12-05' }),
      cobranca('b', { vencimento: '2026-12-19' }),
      cobranca('c', { vencimento: '2026-12-18' }),
    ],
  )
  assert.deepEqual(r.mensalidades, { cobradas: 3, pagas: 1, abertas: 2, aVencer: 1, vencidas: 1, elegiveisSemCobranca: 0 })
  assert.deepEqual(r.tabela.map(l => l.mensalidade), ['paga', 'a_vencer', 'vencida'])
})

test('valores: recorrente é o valor sem a implantação embutida; multa e juros ficam à parte', () => {
  const r = resumir(
    [loja('a'), loja('b'), loja('c')],
    [
      cobranca('a', { status: 'paga', valor: '898.00', taxa_implantacao: '399.00', acrescimo: '10.50' }),
      cobranca('b', { vencimento: '2026-12-10', valor: '599.90', acrescimo: '12.34' }),
      cobranca('c', { valor: '500.05', taxa_implantacao: '100.05' }),
    ],
  )
  assert.deepEqual(r.recorrente, { cobrado: 1498.9, pago: 499, aberto: 999.9, aVencer: 400, vencido: 599.9 })
  assert.deepEqual(r.acrescimo, { cobrado: 22.84, pago: 10.5 })
  assert.equal(r.implantacao.embutida, 499.05)
  assert.equal(r.implantacao.embutidaPaga, 399)
  assert.deepEqual(r.tabela.map(l => l.recorrente), [499, 599.9, 400])
})

test('fechamentos: pagas + abertas = cobradas, a vencer + vencidas = abertas, e o mesmo nos valores', () => {
  const r = resumir(
    [loja('a'), loja('b'), loja('c'), loja('d'), loja('e')],
    [
      cobranca('a', { status: 'paga', valor: '100.10' }),
      cobranca('b', { status: 'paga', valor: '200.20', taxa_implantacao: '50.05' }),
      cobranca('c', { vencimento: '2026-12-01', valor: '300.30' }),
      cobranca('d', { valor: '0.10' }),
      cobranca('e', { valor: '0.20' }),
    ],
  )
  assert.equal(r.mensalidades.pagas + r.mensalidades.abertas, r.mensalidades.cobradas)
  assert.equal(r.mensalidades.aVencer + r.mensalidades.vencidas, r.mensalidades.abertas)
  assert.equal(centavos(r.recorrente.pago + r.recorrente.aberto), r.recorrente.cobrado)
  assert.equal(centavos(r.recorrente.aVencer + r.recorrente.vencido), r.recorrente.aberto)
  assert.equal(r.recorrente.cobrado, 550.85)
})

test('elegível sem cobrança no mês não é vencida: conta à parte e a tabela diz "sem cobrança"', () => {
  const r = resumir([loja('a'), loja('b')], [cobranca('a', { vencimento: '2026-12-01' })])
  assert.equal(r.mensalidades.elegiveisSemCobranca, 1)
  assert.equal(r.mensalidades.vencidas, 1)
  assert.deepEqual(r.tabela[1], { lojaId: 'b', nome: 'Loja b', mensalidade: 'sem_cobranca', vencimento: null, recorrente: null, adesao: 'sem_adesao', adesaoPagaEm: null })
})

test('adesões: pagas só as do mês (com valor), abertas todas (com valor)', () => {
  const r = resumir([loja('a'), loja('b'), loja('c')], [], [
    adesao('a', { status: 'paga', valor: '399.00', pago_em: '2026-12-03T15:00:00Z' }),
    adesao('b', { status: 'paga', valor: '700.00', pago_em: '2026-11-20T15:00:00Z' }),
    adesao('c', { valor: '250.50' }),
  ])
  assert.deepEqual(r.implantacao.adesoesPagas, { qtd: 1, valor: 399 })
  assert.deepEqual(r.implantacao.adesoesAbertas, { qtd: 1, valor: 250.5 })
})

test('adesão paga na virada do mês conta pelo dia de Brasília, não pelo de UTC', () => {
  const paga = (pagoEm: string) => resumir([loja('a')], [], [adesao('a', { status: 'paga', pago_em: pagoEm })]).implantacao.adesoesPagas.qtd
  assert.equal(paga('2026-12-01T01:00:00Z'), 0, '30/11 às 22h em Brasília é novembro')
  assert.equal(paga('2026-12-01T03:30:00Z'), 1, '01/12 às 00h30 em Brasília é dezembro')
  assert.equal(paga('2027-01-01T02:30:00Z'), 1, '31/12 às 23h30 em Brasília ainda é dezembro')
})

test('tabela: só as elegíveis, por nome; cada linha com a cobrança do mês e a adesão; a cobrança de quem não é elegível só entra nos totais', () => {
  const r = resumir(
    [
      loja('z', { nome: 'Zeta' }), loja('a', { nome: 'Alfa' }), loja('m', { nome: 'Mike' }), loja('b', { nome: 'Bravo' }),
      loja('i', { nome: 'Isenta', elegivel: false, isento: true }),
    ],
    [
      cobranca('z', { status: 'paga', vencimento: '2026-12-05', valor: '898.00', taxa_implantacao: '399.00' }),
      cobranca('a', { vencimento: '2026-12-30' }),
      cobranca('m', { vencimento: '2026-12-02', valor: '300.00' }),
      cobranca('i', { valor: '10.00' }),
    ],
    [
      adesao('z', { status: 'paga', pago_em: '2026-12-03T15:00:00Z' }),
      adesao('a'),
    ],
  )
  assert.deepEqual(r.tabela, [
    { lojaId: 'a', nome: 'Alfa', mensalidade: 'a_vencer', vencimento: '2026-12-30', recorrente: 499, adesao: 'aberta', adesaoPagaEm: null },
    { lojaId: 'b', nome: 'Bravo', mensalidade: 'sem_cobranca', vencimento: null, recorrente: null, adesao: 'sem_adesao', adesaoPagaEm: null },
    { lojaId: 'm', nome: 'Mike', mensalidade: 'vencida', vencimento: '2026-12-02', recorrente: 300, adesao: 'sem_adesao', adesaoPagaEm: null },
    { lojaId: 'z', nome: 'Zeta', mensalidade: 'paga', vencimento: '2026-12-05', recorrente: 499, adesao: 'paga', adesaoPagaEm: '2026-12-03T15:00:00Z' },
  ])
  assert.equal(r.mensalidades.cobradas, 4, 'a cobrança da isenta conta nos totais')
})

test('sem loja nem cobrança: tudo zero, sem erro', () => {
  const r = resumir([])
  assert.equal(r.competencia, '2026-12')
  assert.deepEqual(r.lojas, { ativas: 0, cds: 0, isentas: 0, elegiveis: 0, semFicha: 0, semValor: 0, semPrimeiroAcesso: 0, outros: 0, pendentes: 0 })
  assert.deepEqual(r.mensalidades, { cobradas: 0, pagas: 0, abertas: 0, aVencer: 0, vencidas: 0, elegiveisSemCobranca: 0 })
  assert.deepEqual(r.recorrente, { cobrado: 0, pago: 0, aberto: 0, aVencer: 0, vencido: 0 })
  assert.deepEqual(r.acrescimo, { cobrado: 0, pago: 0 })
  assert.deepEqual(r.implantacao, { embutida: 0, embutidaPaga: 0, adesoesPagas: { qtd: 0, valor: 0 }, adesoesAbertas: { qtd: 0, valor: 0 } })
  assert.deepEqual(r.tabela, [])
})
