import { test } from 'node:test'
import assert from 'node:assert/strict'
import { centavos } from '@/lib/centavos'
import { CENARIOS_PADRAO, SIMULADOR_PADRAO, horizonteAteOAlvo, partidaDoResumo, projetar, validarPremissas, type CampoPremissa, type CamposEmTexto, type Partida, type Premissas } from './projecao'
import { resumirSaudeFinanceira, type LojaLida } from './resumo'

// Números sintéticos: nenhum bate com a produção. Toda ficha vale o preço de tabela (399), como no protótipo do simulador.
const PARTIDA: Partida = { competencia: '2026-12', unidades: 12, isentas: 3, cds: 0, comCobranca: 5, pagantesPotenciais: 7, mrrNominal: 1995, mrrPotencial: 2793 }
const PREMISSAS: Premissas = { novasPorMes: 6.5, mensalidade: 399, taxaAdesao: 799, isentasPct: 0, cancelamentoPct: 0 }
const com = (o: Partial<Premissas>): Premissas => ({ ...PREMISSAS, ...o })

const quase = (obtido: number, esperado: number) => assert.ok(Math.abs(obtido - esperado) < 1e-9, `${obtido} difere de ${esperado}`)

// A conta do protótipo do simulador (função O5), transcrita só para servir de oráculo independente da `projetar`.
function prototipo(p: Partida, x: Premissas, meses: number) {
  let unidades = p.unidades
  let base = p.pagantesPotenciais
  let pagantes = p.pagantesPotenciais
  let recorrente = 0
  let adesoes = 0
  const retencao = 1 - x.cancelamentoPct / 100
  const novasPagantes = x.novasPorMes * (1 - x.isentasPct / 100)
  for (let s = 1; s <= meses; s++) {
    pagantes = base * retencao
    recorrente += pagantes * x.mensalidade
    adesoes += novasPagantes * x.taxaAdesao
    unidades = unidades * retencao + x.novasPorMes
    base = pagantes + novasPagantes
  }
  return { unidades, pagantes, mrr: pagantes * x.mensalidade, recorrente, adesoes }
}

test('P1: 12 meses sem cancelamento nem isenção batem com a conta feita à mão', () => {
  // unidades 12 + 12 × 6,5; pagantes 7 + 11 × 6,5; recorrente 399 × Σ(7 + 6,5 × (s − 1)) = 399 × 513; adesões 12 × 6,5 × 799.
  assert.deepEqual(projetar(PARTIDA, PREMISSAS, 12).final, {
    unidades: 90, pagantes: 78.5, mrr: 31321.5, arr: 375858, recorrente: 204687, adesoes: 62322, bruta: 267009,
  })
})

test('P1: com cancelamento e isenção, bate com a conta do protótipo', () => {
  const x = com({ novasPorMes: 4, isentasPct: 12.5, cancelamentoPct: 1.5 })
  const esperado = prototipo(PARTIDA, x, 18)
  const { final } = projetar(PARTIDA, x, 18)
  quase(final.unidades, esperado.unidades)
  quase(final.pagantes, esperado.pagantes)
  assert.equal(final.mrr, centavos(esperado.mrr))
  assert.equal(final.recorrente, centavos(esperado.recorrente))
  assert.equal(final.adesoes, centavos(esperado.adesoes))
})

test('P2: a base atual entra pelo valor da ficha de cada loja, e as novas pelo preço da premissa', () => {
  // 2 com cobrança (329,90 + 429,10) e 1 pendente com valor (329,90): a ficha não é igual ao preço de tabela.
  const partida: Partida = { competencia: '2026-12', unidades: 5, isentas: 1, cds: 0, comCobranca: 2, pagantesPotenciais: 3, mrrNominal: 759, mrrPotencial: 1088.9 }
  const x = com({ novasPorMes: 2, cancelamentoPct: 10 })
  const [, mes1, mes2] = projetar(partida, x, 2).serie
  // 1º mês: toda a base regularizada, menos 10% que cancelam: 1088,90 × 0,9.
  assert.equal(mes1.mrr, 980.01)
  quase(mes1.pagantes, 2.7)
  // 2º mês: as 2 novas do 1º mês (a 399 cada) entram na base e pagam; tudo menos 10%: (980,01 + 2 × 399) × 0,9 = 1600,209.
  assert.equal(mes2.mrr, 1600.21)
  quase(mes2.pagantes, 4.23)
})

const lojaLida = (id: string, o: Partial<LojaLida> = {}): LojaLida => ({
  id, nome: `Loja ${id}`, tipo: 'loja', isento: false, teve_primeiro_acesso: true, tem_ficha: true, tem_valor: true, elegivel: true,
  que_paga: true, valor_mensal: '329.90', taxa_ficha: '650.00', primeira_competencia: '2026-10', contrato_assinado: true, ...o,
})

test('P3: a partida sai do resumo ao vivo, e o mês 0 da série é a posição de hoje', () => {
  const resumo = resumirSaudeFinanceira({
    lojas: [
      lojaLida('a'), lojaLida('b', { valor_mensal: '429.10' }),
      lojaLida('c', { primeira_competencia: null }), // elegível ainda sem a 1ª cobrança: paga depois de regularizar
      lojaLida('d', { elegivel: false, tem_valor: false, valor_mensal: null, primeira_competencia: null }), // sem valor na ficha: fica de fora
      lojaLida('e', { isento: true, elegivel: false, que_paga: false, primeira_competencia: null }),
      lojaLida('cd', { tipo: 'cd', elegivel: false, que_paga: false, primeira_competencia: null }),
    ],
    cobrancas: [],
    adesoes: [],
    fichas: [],
  }, '2026-12-19')
  const partida = partidaDoResumo(resumo)
  assert.deepEqual(partida, { competencia: '2026-12', unidades: 6, isentas: 2, cds: 1, comCobranca: 2, pagantesPotenciais: 3, mrrNominal: 759, mrrPotencial: 1088.9 })

  const [hoje, mes1] = projetar(partida, com({ novasPorMes: 0 }), 1).serie
  assert.deepEqual(hoje, { mes: '2026-12', unidades: 6, pagantes: 2, mrr: 759 })
  // O mês seguinte já tem a base regularizada, sem cancelamento.
  assert.deepEqual(mes1, { mes: '2027-01', unidades: 6, pagantes: 3, mrr: 1088.9 })
})

test('P4: sem cancelamento a série cresce em linha reta: unidades +6,5 por mês e pagantes +6,5 a partir do 2º mês', () => {
  const { serie } = projetar(PARTIDA, PREMISSAS, 12)
  assert.equal(serie.length, 13)
  serie.forEach((ponto, s) => {
    quase(ponto.unidades, 12 + 6.5 * s)
    if (s >= 1) quase(ponto.pagantes, 7 + 6.5 * (s - 1))
  })
})

test('P5: cancelamento de 100% zera pagantes e receita; sobram só as unidades do último mês e as adesões da entrada', () => {
  const { final } = projetar(PARTIDA, com({ cancelamentoPct: 100 }), 12)
  assert.equal(final.pagantes, 0)
  assert.equal(final.mrr, 0)
  assert.equal(final.arr, 0)
  assert.equal(final.recorrente, 0)
  assert.equal(final.unidades, 6.5)
  assert.equal(final.adesoes, 62322)
  assert.equal(final.bruta, 62322)
})

test('P6: isenção de 100% não gera adesão e as novas lojas não pagam; quem paga é só a base', () => {
  const { final } = projetar(PARTIDA, com({ isentasPct: 100 }), 12)
  assert.equal(final.adesoes, 0)
  assert.equal(final.pagantes, 7)
  assert.equal(final.mrr, 2793)
  assert.equal(final.recorrente, 12 * 2793)
  assert.equal(final.unidades, 90)
})

test('P7: horizonte de 1 mês tem dois pontos e as novas lojas só geram a adesão', () => {
  const { serie, final } = projetar(PARTIDA, com({ cancelamentoPct: 10 }), 1)
  assert.deepEqual(serie.map(p => p.mes), ['2026-12', '2027-01'])
  assert.equal(final.mrr, 2513.7)
  assert.equal(final.recorrente, 2513.7)
  assert.equal(final.adesoes, 5193.5)
})

test('P7: horizonte de 120 meses tem 121 pontos e termina 10 anos depois, virando o ano certo', () => {
  const { serie } = projetar(PARTIDA, PREMISSAS, 120)
  assert.equal(serie.length, 121)
  assert.equal(serie[12].mes, '2027-12')
  assert.equal(serie[13].mes, '2028-01')
  assert.equal(serie[120].mes, '2036-12')
})

test('P7: horizonte que não é inteiro a partir de 1 não é projetado', () => {
  for (const horizonte of [0, -3, 2.5, Number.NaN]) assert.throws(() => projetar(PARTIDA, PREMISSAS, horizonte), RangeError)
})

test('P8: partida zerada não gera NaN nem infinito e cresce só pelas lojas novas', () => {
  const zerada: Partida = { competencia: '2026-12', unidades: 0, isentas: 0, cds: 0, comCobranca: 0, pagantesPotenciais: 0, mrrNominal: 0, mrrPotencial: 0 }
  const { serie, final } = projetar(zerada, com({ cancelamentoPct: 5, isentasPct: 20 }), 12)
  for (const ponto of serie) for (const valor of [ponto.unidades, ponto.pagantes, ponto.mrr]) assert.ok(Number.isFinite(valor))
  for (const valor of Object.values(final)) assert.ok(Number.isFinite(valor))
  assert.equal(serie[1].mrr, 0)
  quase(serie[1].unidades, 6.5)
  quase(serie[2].pagantes, 6.5 * 0.8 * 0.95)
})

test('P9: todo valor em reais fecha no centavo e a receita bruta é a soma do que a tela mostra', () => {
  // Ficha igual ao preço (329,90) para a conta do protótipo valer de oráculo: ela arredonda só no fim.
  const partida: Partida = { ...PARTIDA, mrrNominal: 1649.5, mrrPotencial: 2309.3 }
  const x = com({ mensalidade: 329.9, taxaAdesao: 799.99, cancelamentoPct: 1.5 })
  const { serie, final } = projetar(partida, x, 12)
  const esperado = prototipo(partida, x, 12)
  assert.equal(final.recorrente, centavos(esperado.recorrente))
  assert.equal(final.adesoes, centavos(esperado.adesoes))
  assert.equal(final.mrr, centavos(esperado.mrr))
  assert.equal(final.arr, centavos(final.mrr * 12))
  assert.equal(final.bruta, centavos(final.recorrente + final.adesoes))
  for (const valor of [final.mrr, final.arr, final.recorrente, final.adesoes, final.bruta, ...serie.map(p => p.mrr)]) assert.equal(centavos(valor), valor)
})

const CAMPOS: CamposEmTexto = { novasPorMes: '6,5', mensalidade: '399', taxaAdesao: '799', isentasPct: '0', cancelamentoPct: '0', horizonte: '12' }
const campos = (o: Partial<CamposEmTexto>): CamposEmTexto => ({ ...CAMPOS, ...o })

test('P10: campos válidos viram números, no padrão brasileiro de digitar', () => {
  assert.deepEqual(validarPremissas(CAMPOS), { ok: true, premissas: PREMISSAS, horizonte: 12 })
  const validado = validarPremissas(campos({ mensalidade: '1.880,50', novasPorMes: '0', isentasPct: '100', cancelamentoPct: '100', horizonte: '120' }))
  assert.deepEqual(validado, {
    ok: true,
    premissas: { novasPorMes: 0, mensalidade: 1880.5, taxaAdesao: 799, isentasPct: 100, cancelamentoPct: 100 },
    horizonte: 120,
  })
  assert.equal(validarPremissas(campos({ horizonte: '1' })).ok, true)
})

test('P10: cada campo inválido é apontado, e nenhum número sai', () => {
  const invalidos: [CampoPremissa, string][] = [
    ['novasPorMes', ''], ['novasPorMes', 'abc'], ['novasPorMes', '-1'],
    ['mensalidade', '  '], ['mensalidade', '1,999'], ['mensalidade', '-0,01'],
    ['novasPorMes', '1000,5'], ['mensalidade', '100.000,01'], ['taxaAdesao', '10000000000'],
    ['taxaAdesao', '799,001'], ['taxaAdesao', 'R$ 799'],
    ['isentasPct', '100,1'], ['isentasPct', '-5'],
    ['cancelamentoPct', '101'], ['cancelamentoPct', ''],
    ['horizonte', '0'], ['horizonte', '121'], ['horizonte', '2,5'], ['horizonte', ''],
  ]
  for (const [campo, texto] of invalidos) {
    assert.deepEqual(validarPremissas(campos({ [campo]: texto })), { ok: false, invalidos: [campo] }, `${campo}: "${texto}"`)
  }
})

test('P10: vários campos inválidos vêm todos, na ordem da tela', () => {
  assert.deepEqual(validarPremissas(campos({ horizonte: '0', novasPorMes: '-1', cancelamentoPct: '200' })), {
    ok: false, invalidos: ['novasPorMes', 'cancelamentoPct', 'horizonte'],
  })
})

test('P11: os cenários vão até dezembro de 2027; passado o alvo, o horizonte fica em 1 mês', () => {
  assert.equal(horizonteAteOAlvo('2026-12'), 12)
  assert.equal(horizonteAteOAlvo('2027-01'), 11)
  assert.equal(horizonteAteOAlvo('2027-11'), 1)
  assert.equal(horizonteAteOAlvo('2027-12'), 1)
  assert.equal(horizonteAteOAlvo('2028-03'), 1)
})

test('P12: os três cenários e o simulador começam dos padrões do protótipo, 399 e 799 num lugar só', () => {
  assert.deepEqual(CENARIOS_PADRAO.map(c => [c.chave, c.nome, c.premissas.novasPorMes]), [
    ['conservador', 'Conservador', 4], ['base', 'Base', 6.5], ['otimista', 'Otimista', 10.5],
  ])
  for (const { premissas } of CENARIOS_PADRAO) {
    assert.deepEqual({ ...premissas, novasPorMes: 0 }, { novasPorMes: 0, mensalidade: 399, taxaAdesao: 799, isentasPct: 0, cancelamentoPct: 0 })
  }
  // O simulador começa no cenário Base, em 12 meses: o mesmo resultado do P1.
  assert.deepEqual(SIMULADOR_PADRAO, { premissas: PREMISSAS, horizonte: 12 })
})
