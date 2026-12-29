import { test } from 'node:test'
import assert from 'node:assert/strict'
import { centavos } from '@/lib/centavos'
import type { FichaNaoCobrada } from '@/lib/mensalidade/ficha-sem-loja'
import { resumirSaudeFinanceira, type AdesaoLida, type CobrancaLida, type LojaLida } from './resumo'

// Dia 19/12/2026 em Brasília: competência dez/2026.
const HOJE = '2026-12-19'

const loja = (id: string, o: Partial<LojaLida> = {}): LojaLida => ({
  id, nome: `Loja ${id}`, tipo: 'loja', isento: false, teve_primeiro_acesso: true, tem_ficha: true, tem_valor: true, elegivel: true,
  valor_mensal: '310.00', taxa_ficha: '650.00', primeira_competencia: '2026-10', contrato_assinado: true, que_paga: true, ...o,
})
// Estados que não cobram, com a ficha que cada um tem de verdade (sem ficha não há valor nem taxa).
const SEM_FICHA = { elegivel: false, tem_ficha: false, tem_valor: false, valor_mensal: null, taxa_ficha: null, primeira_competencia: null, contrato_assinado: false } as const
const SEM_VALOR = { elegivel: false, tem_valor: false, valor_mensal: null, primeira_competencia: null } as const
const SEM_ACESSO = { elegivel: false, teve_primeiro_acesso: false, primeira_competencia: null, que_paga: false } as const
// `que_paga` é o `lojaQuePaga` + `grupoQuePaga` do cron: CD e grupo isento nunca pagam, e o 1º acesso é condição do grupo.
const ISENTA = { isento: true, que_paga: false, ...SEM_FICHA } as const
const CD = { tipo: 'cd', que_paga: false, ...SEM_FICHA } as const
const NUNCA_COBRADA = { primeira_competencia: null } as const
const cobranca = (lojaId: string, o: Partial<CobrancaLida> = {}): CobrancaLida => ({
  loja_id: lojaId, status: 'aberta', vencimento: '2026-12-25', valor: '499.00', taxa_implantacao: '0.00', ...o,
})
const adesao = (lojaId: string, o: Partial<AdesaoLida> = {}): AdesaoLida => ({
  loja_id: lojaId, status: 'aberta', valor: '399.00', pago_em: null, ...o,
})
const resumir = (lojas: LojaLida[], cobrancas: CobrancaLida[] = [], adesoes: AdesaoLida[] = [], fichas: FichaNaoCobrada[] = []) =>
  resumirSaudeFinanceira({ lojas, cobrancas, adesoes, fichas }, HOJE)

test('situação da loja: conta ativas (sem o CD), CD e cada pendência, cada loja numa só; a tabela tem as elegíveis', () => {
  const r = resumir([
    loja('e1'), loja('e2'),
    loja('cd', CD),
    loja('isenta', ISENTA),
    loja('sf', SEM_FICHA),
    loja('sv', SEM_VALOR),
    loja('sa', SEM_ACESSO),
  ])
  assert.deepEqual(r.lojas, { ativas: 6, cds: 1, semFicha: 1, semValor: 1, semPrimeiroAcesso: 1, outros: 0 })
  assert.deepEqual(r.tabela.map(l => l.lojaId), ['e1', 'e2'])
})

test('loja não elegível sem motivo conhecido (o critério do cron mudou) conta em "outros" e em pendentes, sem derrubar o resumo', () => {
  const r = resumir([loja('a'), loja('x', { elegivel: false, primeira_competencia: null })])
  assert.deepEqual(r.lojas, { ativas: 2, cds: 0, semFicha: 0, semValor: 0, semPrimeiroAcesso: 0, outros: 1 })
  assert.equal(r.visaoGeral.pendentes, 1)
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
  assert.deepEqual(r.mensalidades, { cobradas: 3, pagas: 1, aVencer: 1, vencidas: 1, elegiveisSemCobranca: 0 })
  assert.deepEqual(r.tabela.map(l => l.mensalidade), ['paga', 'a_vencer', 'vencida'])
})

test('estado da cobrança: a vencer até o prazo sem multa do vencimento, vencida depois', () => {
  const em = (vencimento: string, hoje: string) => {
    const lojas = [loja('a', { primeira_competencia: '2026-12' })]
    const r = resumirSaudeFinanceira({ lojas, cobrancas: [cobranca('a', { vencimento })], adesoes: [], fichas: [] }, hoje)
    return [r.tabela[0].mensalidade, r.mensalidades.vencidas, r.alertas.map(a => a.tipo)]
  }
  const aVencer = ['a_vencer', 0, ['primeira_cobranca_no_prazo']]
  const vencida = ['vencida', 1, ['cobranca_vencida']]
  // 25/12/2026 é feriado numa sexta: o prazo é a segunda, 28/12.
  assert.deepEqual(em('2026-12-25', '2026-12-26'), aVencer)
  assert.deepEqual(em('2026-12-25', '2026-12-28'), aVencer)
  assert.deepEqual(em('2026-12-25', '2026-12-29'), vencida)
  // Vencimento em dia útil (sexta, 11/12): vencida já no dia seguinte.
  assert.deepEqual(em('2026-12-11', '2026-12-11'), aVencer)
  assert.deepEqual(em('2026-12-11', '2026-12-12'), vencida)
})

test('tabela: o recorrente da loja é o valor da cobrança sem a implantação embutida, ao centavo', () => {
  const r = resumir(
    [loja('a'), loja('b'), loja('c')],
    [
      cobranca('a', { status: 'paga', valor: '898.00', taxa_implantacao: '399.00' }),
      cobranca('b', { vencimento: '2026-12-10', valor: '599.90' }),
      cobranca('c', { valor: '500.05', taxa_implantacao: '100.05' }),
    ],
  )
  assert.deepEqual(r.tabela.map(l => l.recorrente), [499, 599.9, 400])
})

test('fechamentos: pagas + a vencer + vencidas = cobradas', () => {
  const r = resumir(
    [loja('a'), loja('b'), loja('c'), loja('d'), loja('e')],
    [
      cobranca('a', { status: 'paga' }),
      cobranca('b', { status: 'paga' }),
      cobranca('c', { vencimento: '2026-12-01' }),
      cobranca('d'),
      cobranca('e'),
    ],
  )
  assert.deepEqual(r.mensalidades, { cobradas: 5, pagas: 2, aVencer: 2, vencidas: 1, elegiveisSemCobranca: 0 })
})

test('elegível sem cobrança no mês não é vencida: conta à parte e a tabela diz "sem cobrança"', () => {
  const r = resumir([loja('a'), loja('b')], [cobranca('a', { vencimento: '2026-12-01' })])
  assert.equal(r.mensalidades.elegiveisSemCobranca, 1)
  assert.equal(r.mensalidades.vencidas, 1)
  assert.deepEqual(r.tabela[1], { lojaId: 'b', nome: 'Loja b', mensalidade: 'sem_cobranca', vencimento: null, recorrente: null, adesao: 'sem_adesao', adesaoPagaEm: null })
})

test('tabela: só as elegíveis, por nome; cada linha com a cobrança do mês e a adesão; a cobrança de quem não é elegível só entra nos totais', () => {
  const r = resumir(
    [
      loja('z', { nome: 'Zeta' }), loja('a', { nome: 'Alfa' }), loja('m', { nome: 'Mike' }), loja('b', { nome: 'Bravo' }),
      loja('i', { nome: 'Isenta', elegivel: false, isento: true, que_paga: false }),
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
  assert.deepEqual(r.lojas, { ativas: 0, cds: 0, semFicha: 0, semValor: 0, semPrimeiroAcesso: 0, outros: 0 })
  assert.deepEqual(r.mensalidades, { cobradas: 0, pagas: 0, aVencer: 0, vencidas: 0, elegiveisSemCobranca: 0 })
  assert.deepEqual(r.tabela, [])
})

// ── Visão geral (D4 revisada): contas do resumo financeiro, da distribuição e da composição da receita ──

test('visão geral, classe por loja: com cobrança gerada, isentas (com o CD) e pendentes; cada loja numa só, e as três somam as unidades', () => {
  const r = resumir([
    loja('cobrada'),
    loja('nunca-cobrada', NUNCA_COBRADA),
    loja('isenta', ISENTA),
    loja('cd', CD),
    loja('sem-ficha', SEM_FICHA),
    loja('sem-valor', SEM_VALOR),
    loja('sem-acesso', SEM_ACESSO),
    loja('outro', { elegivel: false, primeira_competencia: null }),
  ])
  const v = r.visaoGeral
  assert.equal(v.unidades, 8)
  assert.equal(v.comCobranca, 1)
  assert.equal(v.isentas, 2, 'a isenta e o CD')
  assert.equal(v.pendentes, 5, 'nunca cobrada, sem ficha, sem valor, sem 1º acesso e outro')
  assert.equal(v.aguardandoCobranca, 1, 'só a elegível que ainda não teve cobrança')
  assert.equal(v.comCobranca + v.isentas + v.pendentes, v.unidades)
})

test('visão geral, início do mês: elegível já em cobrança, sem a mensalidade do mês gerada, conta com cobrança gerada e no MRR nominal', () => {
  const r = resumir([loja('a', { valor_mensal: '310.00' })], [])
  assert.equal(r.visaoGeral.comCobranca, 1)
  assert.equal(r.visaoGeral.pendentes, 0)
  assert.equal(r.visaoGeral.mrrNominal, 310)
})

test('visão geral, MRR: soma exata dos valores da ficha ao centavo; potencial = nominal + pendentes com valor; ARR = 12 vezes', () => {
  const r = resumir([
    loja('a', { valor_mensal: '329.90' }),
    loja('b', { valor_mensal: '429.10' }),
    loja('c', { valor_mensal: '100.10', ...NUNCA_COBRADA }),
    loja('d', { valor_mensal: '200.20', ...SEM_ACESSO }),
  ])
  const v = r.visaoGeral
  assert.equal(v.mrrNominal, 759)
  assert.equal(v.mrrAdicional, 300.3, '100,10 + 200,20 sem a sobra de ponto flutuante')
  assert.equal(v.mrrPotencial, 1059.3)
  assert.equal(v.arrNominal, 9108)
  assert.equal(v.arrPotencial, 12711.6)
})

test('visão geral, pendente sem ficha ou sem valor: conta em pendentes e em "sem valor", e não soma no potencial', () => {
  const r = resumir([
    loja('a', { valor_mensal: '400.00' }),
    loja('sf', SEM_FICHA),
    loja('sv', SEM_VALOR),
    loja('ok', { valor_mensal: '150.50', ...NUNCA_COBRADA }),
  ])
  const v = r.visaoGeral
  assert.equal(v.pendentes, 3)
  assert.equal(v.pendentesSemValor, 2)
  assert.equal(v.pendentesComValor, 1)
  assert.equal(v.mrrAdicional, 150.5)
  assert.equal(v.mrrPotencial, 550.5)
  assert.equal(v.monetizacaoPotencial, 50, 'potencial = (com cobrança + pendentes com valor) / unidades = 2/4')
})

test('visão geral, adesões pendentes: taxa da ficha de quem ainda não tem cobrança nem adesão, mais as adesões abertas; isenção, paga e já cobrada valem zero', () => {
  const r = resumir(
    [
      loja('regime1', { taxa_ficha: '700.00', ...NUNCA_COBRADA }),
      loja('regime2', { taxa_ficha: '250.00', ...SEM_ACESSO }),
      loja('isenta-da-taxa', { taxa_ficha: '0.00', ...NUNCA_COBRADA }),
      loja('taxa-nula', { taxa_ficha: null, ...NUNCA_COBRADA }),
      loja('aberta', { taxa_ficha: '300.50', ...NUNCA_COBRADA }),
      loja('paga', { taxa_ficha: '500.00', ...NUNCA_COBRADA }),
      loja('ja-cobrada-sem-acesso', { taxa_ficha: '420.00', primeira_competencia: '2026-10', elegivel: false, teve_primeiro_acesso: false, que_paga: false }),
      loja('em-cobranca', { taxa_ficha: '999.00' }),
    ],
    [],
    [
      adesao('aberta', { valor: '300.50' }),
      adesao('paga', { status: 'paga', valor: '500.00', pago_em: '2026-11-03T15:00:00Z' }),
      adesao('em-cobranca', { valor: '120.00' }),
    ],
  )
  // 700 + 250 (taxas das duas sem adesão) + 300,50 (a aberta, uma vez só) + 120 (aberta de loja já cobrada).
  assert.equal(r.visaoGeral.adesoesPendentes, 1370.5)
})

test('visão geral, adesões pendentes: só a adesão aberta de loja que paga (como o cron); CD, grupo isento, grupo sem 1º acesso e loja fora da leitura ficam de fora', () => {
  const r = resumir(
    [
      loja('paga'),
      loja('sem-valor', SEM_VALOR),
      loja('isenta', ISENTA),
      loja('cd', CD),
      loja('sem-acesso', SEM_ACESSO),
    ],
    [],
    [
      adesao('paga', { valor: '100.00' }),
      adesao('sem-valor', { valor: '55.55' }),
      adesao('isenta', { valor: '111.11' }),
      adesao('cd', { valor: '222.22' }),
      adesao('sem-acesso', { valor: '333.33' }),
      // Loja desativada ou de grupo inativo não está nas `lojas`: a adesão dela não é de ninguém que a tela conta.
      adesao('desativada', { valor: '444.44' }),
    ],
  )
  assert.equal(r.visaoGeral.adesoesPendentes, 155.55, '100,00 + 55,55')
  assert.equal(r.visaoGeral.potencialNoMes, centavos(r.visaoGeral.mrrPotencial + 155.55))
})

test('visão geral, potencial no mês da regularização = MRR potencial + adesões pendentes', () => {
  const r = resumir(
    [loja('a', { valor_mensal: '400.00' }), loja('b', { valor_mensal: '150.50', taxa_ficha: '700.00', ...NUNCA_COBRADA })],
  )
  assert.equal(r.visaoGeral.mrrPotencial, 550.5)
  assert.equal(r.visaoGeral.adesoesPendentes, 700)
  assert.equal(r.visaoGeral.potencialNoMes, 1250.5)
})

test('visão geral, sem unidades: percentuais e monetização nulos (nunca NaN), valores em zero', () => {
  const v = resumir([]).visaoGeral
  assert.deepEqual(v.percentuais, { comCobranca: null, isentas: null, pendentes: null })
  assert.equal(v.monetizacao, null)
  assert.equal(v.monetizacaoPotencial, null)
  assert.equal(v.acrescimoPct, null)
  assert.equal(v.unidades, 0)
  assert.equal(v.mrrNominal + v.mrrAdicional + v.mrrPotencial + v.arrNominal + v.arrPotencial + v.adesoesPendentes + v.potencialNoMes, 0)
})

test('visão geral, MRR nominal zero: o acréscimo percentual é nulo, mas o em reais segue', () => {
  const r = resumir([loja('i', ISENTA), loja('p', { valor_mensal: '200.00', ...NUNCA_COBRADA })])
  assert.equal(r.visaoGeral.mrrNominal, 0)
  assert.equal(r.visaoGeral.mrrAdicional, 200)
  assert.equal(r.visaoGeral.acrescimoPct, null)
  assert.equal(r.visaoGeral.monetizacao, 0)
  assert.equal(r.visaoGeral.monetizacaoPotencial, 50)
})

test('visão geral, só isentas: a fatia é 100% e a monetização 0%', () => {
  const v = resumir([loja('i1', ISENTA), loja('i2', ISENTA)]).visaoGeral
  assert.deepEqual(v.percentuais, { comCobranca: 0, isentas: 100, pendentes: 0 })
  assert.equal(v.monetizacao, 0)
})

test('visão geral, percentuais com 1 casa; monetização = com cobrança / unidades, potencial = (com cobrança + pendentes com valor) / unidades; acréscimo com 2 casas', () => {
  const r = resumir([
    loja('c1', { valor_mensal: '100.00' }), loja('c2', { valor_mensal: '100.00' }), loja('c3', { valor_mensal: '100.00' }),
    loja('i1', ISENTA), loja('i2', ISENTA), loja('cd', CD),
    loja('p', { valor_mensal: '100.00', ...NUNCA_COBRADA }),
  ])
  const v = r.visaoGeral
  // 3/7 = 42,857...; 1/7 = 14,285...; a soma dos arredondados pode dar 100,1 (arredondamento).
  assert.deepEqual(v.percentuais, { comCobranca: 42.9, isentas: 42.9, pendentes: 14.3 })
  assert.equal(v.monetizacao, 42.9)
  assert.equal(v.monetizacaoPotencial, 57.1)
  assert.equal(v.acrescimoPct, 33.33, '100 sobre 300')
})

// ── Aba Comercial (#976): pendências e alertas ──

test('pendências: toda pendente e toda loja já cobrada com adesão aberta é uma linha, por nome, com adesão, mensalidade e motivo; quem já cobra sem adesão aberta, a isenta e o CD ficam de fora', () => {
  const r = resumir(
    [
      loja('aguardando', { nome: 'Aguardando', valor_mensal: '310.00', taxa_ficha: '650.00', ...NUNCA_COBRADA }),
      loja('contrato', { nome: 'Contrato', valor_mensal: '200.20', taxa_ficha: '100.00', contrato_assinado: false, ...NUNCA_COBRADA }),
      loja('sem-ficha', { nome: 'SemFicha', ...SEM_FICHA }),
      loja('sem-valor', { nome: 'SemValor', taxa_ficha: '250.00', ...SEM_VALOR }),
      loja('sem-acesso', { nome: 'SemAcesso', valor_mensal: '100.10', taxa_ficha: '0.00', ...SEM_ACESSO }),
      loja('aberta-pendente', { nome: 'AbertaPendente', valor_mensal: '150.50', taxa_ficha: '999.00', ...NUNCA_COBRADA }),
      loja('cobrada-com-adesao', { nome: 'CobradaComAdesao' }),
      loja('cobrada', { nome: 'Cobrada' }),
      loja('isenta', { nome: 'Isenta', ...ISENTA }),
      loja('cd', { nome: 'Cd', ...CD }),
    ],
    [],
    [adesao('aberta-pendente', { valor: '300.50' }), adesao('cobrada-com-adesao', { valor: '120.00' }), adesao('isenta', { valor: '77.00' }), adesao('cd', { valor: '88.00' })],
  )
  assert.deepEqual(r.pendencias.linhas, [
    { lojaId: 'aberta-pendente', nome: 'AbertaPendente', adesao: 300.5, mensalidade: 150.5, motivo: 'adesao_aberta' },
    { lojaId: 'aguardando', nome: 'Aguardando', adesao: 650, mensalidade: 310, motivo: 'aguardando_cobranca' },
    { lojaId: 'cobrada-com-adesao', nome: 'CobradaComAdesao', adesao: 120, mensalidade: null, motivo: 'adesao_aberta' },
    { lojaId: 'contrato', nome: 'Contrato', adesao: 100, mensalidade: 200.2, motivo: 'contrato_nao_assinado' },
    { lojaId: 'sem-acesso', nome: 'SemAcesso', adesao: 0, mensalidade: 100.1, motivo: 'sem_primeiro_acesso' },
    { lojaId: 'sem-ficha', nome: 'SemFicha', adesao: 0, mensalidade: null, motivo: 'sem_ficha' },
    { lojaId: 'sem-valor', nome: 'SemValor', adesao: 250, mensalidade: null, motivo: 'sem_valor' },
  ])
})

test('pendências: os totais da tela (recorrente adicional, taxas de adesão e potencial inicial) são os da Visão geral e a soma das linhas', () => {
  const r = resumir(
    [
      loja('a', { valor_mensal: '310.00', taxa_ficha: '650.00', ...NUNCA_COBRADA }),
      loja('b', { valor_mensal: '200.20', taxa_ficha: '100.00', ...NUNCA_COBRADA }),
      loja('c', { ...SEM_VALOR, taxa_ficha: '250.00' }),
      loja('d', { valor_mensal: '150.50', ...NUNCA_COBRADA }),
      loja('e'),
    ],
    [],
    [adesao('d', { valor: '300.50' }), adesao('e', { valor: '120.00' })],
  )
  const { linhas, potencialInicial } = r.pendencias
  assert.equal(r.visaoGeral.mrrAdicional, 660.7)
  assert.equal(r.visaoGeral.adesoesPendentes, 1420.5)
  assert.equal(potencialInicial, 2081.2)
  assert.equal(centavos(linhas.reduce((t, l) => t + (l.mensalidade ?? 0), 0)), r.visaoGeral.mrrAdicional)
  assert.equal(centavos(linhas.reduce((t, l) => t + l.adesao, 0)), r.visaoGeral.adesoesPendentes)
  assert.equal(potencialInicial, centavos(r.visaoGeral.potencialNoMes - r.visaoGeral.mrrNominal))
})

test('alertas: cobrança vencida, 1ª cobrança a vencer, ficha que o cron não cobra e adesão pendente (aberta ou contrato não assinado); a 2ª cobrança a vencer não alerta', () => {
  const r = resumir(
    [
      loja('vencida', { nome: 'Vencida' }),
      loja('primeira', { nome: 'Primeira', primeira_competencia: '2026-12' }),
      loja('segunda', { nome: 'Segunda', primeira_competencia: '2026-11' }),
      loja('paga', { nome: 'Paga', primeira_competencia: '2026-12' }),
      loja('aberta', { nome: 'Aberta' }),
      loja('contrato', { nome: 'Contrato', contrato_assinado: false, ...NUNCA_COBRADA }),
      loja('antiga-sem-contrato', { nome: 'AntigaSemContrato', contrato_assinado: false }),
      loja('cd', { nome: 'Cd', ...CD }),
    ],
    [
      cobranca('vencida', { vencimento: '2026-12-01' }),
      cobranca('primeira', { vencimento: '2026-12-25' }),
      cobranca('segunda', { vencimento: '2026-12-25' }),
      cobranca('paga', { status: 'paga', vencimento: '2026-12-05' }),
      // Loja desativada: fora da leitura, sem nome na tela.
      cobranca('desativada', { vencimento: '2026-12-01' }),
    ],
    [adesao('aberta'), adesao('cd')],
    [{ grupo: 'Grupo X', ficha: 'Ficha sem loja', loja: null }, { grupo: 'Grupo Y', ficha: 'Ficha desativada', loja: 'Loja Y' }],
  )
  assert.deepEqual(r.alertas, [
    { tipo: 'cobranca_vencida', loja: 'Vencida' },
    { tipo: 'primeira_cobranca_no_prazo', loja: 'Primeira' },
    { tipo: 'ficha_nao_cobrada', ficha: 'Ficha sem loja', grupo: 'Grupo X', loja: null },
    { tipo: 'ficha_nao_cobrada', ficha: 'Ficha desativada', grupo: 'Grupo Y', loja: 'Loja Y' },
    { tipo: 'adesao_pendente', loja: 'Aberta' },
    { tipo: 'adesao_pendente', loja: 'Contrato' },
  ])
})

test('alertas: no dia do vencimento a 1ª cobrança ainda está no prazo; no dia seguinte vira vencida', () => {
  const lojas = [loja('a', { primeira_competencia: '2026-12' })]
  assert.deepEqual(resumir(lojas, [cobranca('a', { vencimento: '2026-12-19' })]).alertas, [{ tipo: 'primeira_cobranca_no_prazo', loja: 'Loja a' }])
  assert.deepEqual(resumir(lojas, [cobranca('a', { vencimento: '2026-12-18' })]).alertas, [{ tipo: 'cobranca_vencida', loja: 'Loja a' }])
})
