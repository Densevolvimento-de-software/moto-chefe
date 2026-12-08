import { test } from 'node:test'
import assert from 'node:assert/strict'
import { brl, escopoDaTela, liquidoDaComissaoForma2, montarPainel, serieDaTendencia, variacao, visaoDoPainel, type EntradaPainel } from './dashboard-painel'
import { paramsDoSimulador, simularGanhos } from './simulador-comissao'

const kpis = { totalVendas: 9, faturamento: 101931, estoque: 4, valorEstoque: 0, transferenciasPendentes: 0, garantiasAtivas: 0, osAbertas: 7 }
const kpisAnt = { ...kpis, totalVendas: 3, faturamento: 29980 }
const base: EntradaPainel = {
  kpis, kpisAnt, papel: 'admin_socio', isVendedor: false, motoMaisVendida: { modelo: 'JET', total: 2 },
  conciliacaoPendentes: 0, faturamentoOS: { servicos: 0, pecas: 0 }, faixasOTE: [], simuladorLigado: true,
  descontos: { qtd: 1, margem: 500, preco: 0, estimados: 0 } as EntradaPainel['descontos'],
}
const rotulos = (p: ReturnType<typeof montarPainel>) => ({ manchete: p.manchete.map(m => m.rotulo), indicadores: p.indicadores.map(i => i.rotulo) })

test('admin: rótulos da manchete e dos indicadores, na ordem', () => {
  assert.deepEqual(rotulos(montarPainel(base)), {
    manchete: ['Faturamento', 'Motos vendidas', 'Ticket médio'],
    indicadores: ['Showroom', 'Valor em showroom', 'Transferências pendentes', 'Garantias ativas', 'OS abertas', 'OS · serviços', 'OS · peças', 'Conciliação cartão', 'Descontos'],
  })
})

test('aux_adm (não admin): montarPainel não devolve valor do showroom nem conciliação', () => {
  const r = rotulos(montarPainel({ ...base, papel: 'aux_adm' }))
  assert.ok(!r.indicadores.includes('Valor em showroom'))
  assert.ok(!r.indicadores.includes('Conciliação cartão'))
})

test('vendedor: rótulos da manchete e dos indicadores, na ordem', () => {
  assert.deepEqual(rotulos(montarPainel({ ...base, papel: 'vendedor', isVendedor: true })), {
    manchete: ['Total de vendas', 'Motos vendidas', 'Comissão'],
    indicadores: ['Mais vendida', 'Premiação OTE', 'Descontos'],
  })
})

test('vendedor com o simulador do grupo desligado: sem o card Premiação OTE, e o resto do painel segue igual', () => {
  assert.deepEqual(rotulos(montarPainel({ ...base, papel: 'vendedor', isVendedor: true, simuladorLigado: false })), {
    manchete: ['Total de vendas', 'Motos vendidas', 'Comissão'],
    indicadores: ['Mais vendida', 'Descontos'],
  })
})

test('forma 2 com o simulador do grupo desligado: sem o card Premiação OTE, e a comissão do card continua', () => {
  const p = montarPainel(vendedorForma2({ simuladorLigado: false }))
  assert.ok(!p.indicadores.some(i => i.rotulo === 'Premiação OTE'))
  assert.equal(p.manchete[2].valor, 'R$ 1.830,40')
})

test('conciliação com pendência vira alerta e leva à tela', () => {
  const c = montarPainel({ ...base, conciliacaoPendentes: 3 }).indicadores.find(i => i.rotulo === 'Conciliação cartão')!
  assert.deepEqual([c.valor, c.alerta, c.href], ['3 pendentes', true, '/conciliacao'])
  const ok = montarPainel(base).indicadores.find(i => i.rotulo === 'Conciliação cartão')!
  assert.deepEqual([ok.valor, ok.alerta], ['Em dia', false])
})

test('ticket médio é faturamento ÷ motos, e zero sem vendas', () => {
  const t = montarPainel(base).manchete[2]
  assert.equal(t.valor, 'R$ 11.325,67')
  assert.equal(montarPainel({ ...base, kpis: { ...kpis, totalVendas: 0, faturamento: 0 } }).manchete[2].valor, 'R$ 0,00')
})

test('variação contra o período anterior', () => {
  assert.deepEqual(variacao(9, 3), { sentido: 'alta', texto: '+200%' })
  assert.deepEqual(variacao(2, 4), { sentido: 'baixa', texto: '-50%' })
  assert.deepEqual(variacao(5, 0), { sentido: 'alta', texto: 'novo' })
  assert.equal(variacao(0, 0), null)
})

test('vendedor: comissão a 0,5% do faturamento e premiação pela faixa, com a variação', () => {
  const p = montarPainel({ ...base, papel: 'vendedor', isVendedor: true, faixasOTE: [{ valorMinimoVendas: '50000', premiacao: '300' }] })
  assert.equal(p.manchete[2].valor, 'R$ 509,66')
  const premiacao = p.indicadores.find(i => i.rotulo === 'Premiação OTE')!
  assert.equal(premiacao.valor, 'R$ 300,00')
  assert.equal(premiacao.dica, 'novo · R$ 0,00 no período anterior')
})

test('vendedor com meta: a faixa mostra faturamento cheio, motos e faturamento líquido (base da comissão)', () => {
  const p = montarPainel({
    ...base, papel: 'vendedor', isVendedor: true,
    faturamentoCheio: { atual: 110000, anterior: 29980 },
  })
  assert.deepEqual(p.manchete.map(m => m.rotulo), ['Faturamento', 'Motos vendidas', 'Faturamento líquido'])
  assert.equal(p.manchete[0].valor, 'R$ 110.000,00')
  assert.equal(p.manchete[0].anterior, 'R$ 29.980,00')
  assert.equal(p.manchete[2].valor, 'R$ 101.931,00')
})

test('sócio com vendedor escolhido: o terceiro número é o faturamento líquido desse vendedor, no lugar do ticket médio', () => {
  const p = montarPainel({ ...base, liquidoDoVendedor: { atual: 9700, anterior: 0 } })
  assert.deepEqual(p.manchete.map(m => m.rotulo), ['Faturamento', 'Motos vendidas', 'Faturamento líquido'])
  assert.equal(p.manchete[2].valor, 'R$ 9.700,00')
})

test('sócio sem vendedor escolhido: continua com o ticket médio', () => {
  assert.equal(montarPainel(base).manchete[2].rotulo, 'Ticket médio')
})

const mecanico: EntradaPainel = { ...base, descontos: undefined, papel: 'mecanico', isVendedor: false, faturamentoOS: { servicos: 1500, pecas: 800 } }

test('mecânico com o faturamento oculto: só a contagem de motos, e nenhum valor em R$ no painel', () => {
  const p = montarPainel({ ...mecanico, ocultaFaturamento: true })
  assert.deepEqual(rotulos(p), {
    manchete: ['Motos vendidas'],
    indicadores: ['Showroom', 'Transferências pendentes', 'Garantias ativas', 'OS abertas'],
  })
  assert.ok(!JSON.stringify(p).includes('R$'), JSON.stringify(p))
})

test('mecânico sem o faturamento oculto: a manchete e as OS seguem com valor em R$', () => {
  const p = montarPainel(mecanico)
  assert.deepEqual(rotulos(p), {
    manchete: ['Faturamento', 'Motos vendidas', 'Ticket médio'],
    indicadores: ['Showroom', 'Transferências pendentes', 'Garantias ativas', 'OS abertas', 'OS · serviços', 'OS · peças'],
  })
  assert.equal(p.indicadores.find(i => i.rotulo === 'OS · peças')?.valor, 'R$ 800,00')
})

test('visão do painel: vendedor comum vê a própria tela; sócio com papel extra vendedor vê a do grupo sem filtro, a do vendedor só com o próprio nome', () => {
  const usuarioId = 'u-socio'
  assert.equal(visaoDoPainel({ isVendedor: true, isAdmin: false, filtroVendedor: usuarioId, usuarioId }), 'vendedor')
  assert.equal(visaoDoPainel({ isVendedor: true, isAdmin: false, usuarioId }), 'vendedor')
  assert.equal(visaoDoPainel({ isVendedor: true, isAdmin: true, usuarioId }), 'padrao')
  assert.equal(visaoDoPainel({ isVendedor: true, isAdmin: true, filtroVendedor: usuarioId, usuarioId }), 'vendedor')
  assert.equal(visaoDoPainel({ isVendedor: true, isAdmin: true, filtroVendedor: 'u-outro', usuarioId }), 'padrao')
  assert.equal(visaoDoPainel({ isVendedor: false, isAdmin: false, filtroVendedor: usuarioId, usuarioId }), 'padrao')
  assert.equal(visaoDoPainel({ isVendedor: false, isAdmin: false, usuarioId }), 'padrao')
})

test('escopo da tela: a visão manda em todas as seções; sócio com outro vendedor escolhido não é vendedor na tela', () => {
  const socioComOutroVendedor = escopoDaTela({ isVendedor: true, isAdmin: true, isAuxAdm: false, filtroVendedor: 'u-outro', usuarioId: 'u-socio' })
  assert.equal(socioComOutroVendedor.visao, 'padrao')
  assert.equal(socioComOutroVendedor.vendedorNaTela, false)
  const vendedorPuro = escopoDaTela({ isVendedor: true, isAdmin: false, isAuxAdm: false, usuarioId: 'u-vend' })
  assert.equal(vendedorPuro.vendedorNaTela, true)
  const mecanico = escopoDaTela({ isVendedor: false, isAdmin: false, isAuxAdm: false, usuarioId: 'u-mec' })
  assert.equal(mecanico.vendedorNaTela, false)
})

test('tendência da manchete: com o faturamento cheio, a série é a bruta, a mesma base do número', () => {
  const bruta = [{ valor: 100 }]
  const liquida = [{ valor: 97 }]
  assert.deepEqual(serieDaTendencia({ comCheio: true, bruta, liquida }), bruta)
  assert.deepEqual(serieDaTendencia({ comCheio: false, bruta, liquida }), liquida)
  assert.deepEqual(serieDaTendencia({ comCheio: false, bruta, liquida: null }), bruta)
})

test('sócio com papel extra vendedor: filtro vazio é a visão do grupo, sem card; o próprio nome, a do vendedor; outro vendedor, a do sócio com ele', () => {
  const socio = { isVendedor: true, isAdmin: true, isAuxAdm: false, usuarioId: 'u-socio' }
  const semFiltro = escopoDaTela(socio)
  assert.equal(semFiltro.visao, 'padrao')
  assert.equal(semFiltro.vendedorNaTela, false)
  const proprio = escopoDaTela({ ...socio, filtroVendedor: 'u-socio' })
  assert.equal(proprio.visao, 'vendedor')
  assert.equal(proprio.vendedorNaTela, true)
  const outro = escopoDaTela({ ...socio, filtroVendedor: 'u-outro' })
  assert.equal(outro.visao, 'padrao')
  assert.equal(outro.vendedorNaTela, false)
})

// Forma 2 (#512): o 1º card é o cheio, o 3º é a comissão do líquido, e a faixa mostra a conta.
const kpisForma2 = { ...kpis, totalVendas: 7, faturamento: 183040 }
const kpisAntForma2 = { ...kpisAnt, faturamento: 156750 }
const forma2 = (over: Partial<NonNullable<EntradaPainel['comissaoForma2']>> = {}): EntradaPainel['comissaoForma2'] => ({
  cheio: { atual: 201570, anterior: 188900 }, percentual: 1, percentualAnt: 1, baseMesAnt: 156750, mesAnterior: '2026-11', dentroDoMes: true, ...over,
})
const vendedorForma2 = (over: Partial<EntradaPainel> = {}): EntradaPainel => ({
  ...base, papel: 'vendedor', isVendedor: true, kpis: kpisForma2, kpisAnt: kpisAntForma2, comissaoForma2: forma2(), ...over,
})
const itensDaFaixa = (p: ReturnType<typeof montarPainel>) => p.faixaComissao?.itens.map(i => [i.rotulo, i.valor])

test('forma 2 sem meta: 1º card é o faturamento cheio, 3º é a comissão, e a faixa mostra a conta', () => {
  const p = montarPainel(vendedorForma2())
  assert.deepEqual(p.manchete.map(m => m.rotulo), ['Faturamento', 'Motos vendidas', 'Comissão'])
  assert.equal(p.manchete[0].valor, 'R$ 201.570,00')
  assert.equal(p.manchete[2].valor, 'R$ 1.830,40')
  assert.equal(p.manchete[2].anterior, 'R$ 1.567,50')
  assert.deepEqual(itensDaFaixa(p), [
    ['Faturamento líquido', 'R$ 183.040,00'],
    ['Taxas de cartão', 'R$ 18.530,00'],
    ['Percentual da regra', '1,0%'],
    ['Comissão', 'R$ 1.830,40'],
  ])
  assert.equal(p.faixaComissao?.nota, null)
})

test('forma 2: a variação da comissão compara com a comissão do período anterior', () => {
  assert.equal(montarPainel(vendedorForma2()).manchete[2].variacao?.texto, '+17%')
})

test('forma 2 com meta: o mesmo bloco, sem o card de faturamento líquido antigo', () => {
  const p = montarPainel(vendedorForma2({ faturamentoCheio: { atual: 201570, anterior: 188900 } }))
  assert.deepEqual(p.manchete.map(m => m.rotulo), ['Faturamento', 'Motos vendidas', 'Comissão'])
  assert.equal(p.manchete[2].valor, 'R$ 1.830,40')
})

test('forma 2 sem regra de moto no mês: o card e a faixa dizem "Sem regra", nunca R$ 0,00', () => {
  const p = montarPainel(vendedorForma2({ comissaoForma2: forma2({ percentual: null }) }))
  assert.equal(p.manchete[2].valor, 'Sem regra')
  assert.deepEqual(itensDaFaixa(p)?.slice(2), [['Percentual da regra', 'Sem regra'], ['Comissão', 'Sem regra']])
  assert.equal(p.faixaComissao?.nota, 'Sem regra de comissão de moto própria neste mês.')
})

test('forma 2 em período que não fica num mês só: comissão diz "Por mês" e a nota explica, como na Folha', () => {
  const p = montarPainel(vendedorForma2({ comissaoForma2: forma2({ dentroDoMes: false }) }))
  assert.equal(p.manchete[2].valor, 'Por mês')
  assert.equal(p.manchete[2].variacao, null)
  assert.equal(p.faixaComissao?.nota, 'A comissão é calculada por mês, como na Folha.')
})

test('sem o bloco de forma 2, o painel do vendedor segue como antes, sem faixa', () => {
  const p = montarPainel({ ...base, papel: 'vendedor', isVendedor: true })
  assert.equal(p.faixaComissao, undefined)
  assert.equal(p.manchete[2].rotulo, 'Comissão')
  assert.equal(p.manchete[2].valor, 'R$ 509,66')
})

test('forma 2: o trio não tem sparkline, nem no faturamento cheio nem nas motos', () => {
  const p = montarPainel(vendedorForma2())
  assert.ok(p.manchete.every(m => m.serie === null))
})

test('forma 2 com venda zero: o percentual é o da regra vigente, nunca 0,0% calculado', () => {
  const p = montarPainel(vendedorForma2({ kpis: { ...kpisForma2, faturamento: 0, totalVendas: 0 }, comissaoForma2: forma2({ percentual: 1.5 }) }))
  assert.equal(itensDaFaixa(p)?.[2][1], '1,5%')
  assert.equal(p.manchete[2].valor, 'R$ 0,00')
})

test('forma 2 com venda zero e sem regra: "Sem regra", e não 0,0%', () => {
  const p = montarPainel(vendedorForma2({ kpis: { ...kpisForma2, faturamento: 0, totalVendas: 0 }, comissaoForma2: forma2({ percentual: null }) }))
  assert.equal(itensDaFaixa(p)?.[2][1], 'Sem regra')
})

test('forma 2: sem regra no mês de comparação, o card Comissão não mostra variação nem R$ 0,00 como anterior', () => {
  const p = montarPainel(vendedorForma2({ comissaoForma2: forma2({ percentualAnt: null }) }))
  const card = p.manchete.find(m => m.rotulo === 'Comissão')
  assert.equal(card?.variacao, null)
  assert.equal(card?.anterior, '')
})

test('forma 2: o card Comissão compara com o mesmo período do mês anterior, com o líquido dele', () => {
  const p = montarPainel(vendedorForma2())
  const card = p.manchete.find(m => m.rotulo === 'Comissão')
  assert.equal(card?.comparacao, 'mesmo período de novembro')
  assert.equal(card?.anterior, 'R$ 1.567,50')
})

const cheioForma1 = { atual: 186300, anterior: 172400 }
const forma1 = (over: Partial<NonNullable<EntradaPainel['comissaoForma1']>> = {}): EntradaPainel['comissaoForma1'] => ({
  cheio: cheioForma1, percentual: 1, percentualAnt: 1, baseMesAnt: 172400, mesAnterior: '2026-11', dentroDoMes: true, ...over,
})
const vendedorForma1 = (over: Partial<EntradaPainel> = {}): EntradaPainel => ({ ...base, papel: 'vendedor', isVendedor: true, comissaoForma1: forma1(), ...over })

test('forma 1: o 3º card é a comissão sobre o cheio das motos e a faixa mostra a conta', () => {
  const p = montarPainel(vendedorForma1())
  assert.deepEqual(p.manchete.map(m => m.rotulo), ['Faturamento', 'Motos vendidas', 'Comissão'])
  assert.equal(p.manchete[2].valor, 'R$ 1.863,00')
  assert.deepEqual(p.faixaComissao, {
    itens: [
      { rotulo: 'Valor cheio das motos', valor: 'R$ 186.300,00' },
      { rotulo: 'Percentual da regra', valor: '1,0%' },
      { rotulo: 'Comissão', valor: 'R$ 1.863,00', destaque: true },
    ],
    nota: 'Não desconta taxa de cartão',
  })
})

test('forma 1 sem meta: o 1º card é o faturamento cheio', () => {
  assert.equal(montarPainel(vendedorForma1()).manchete[0].valor, 'R$ 186.300,00')
})

test('forma 1 com meta (faturamento cheio passado): o trio da comissão vence, com o cheio no 1º card e a comissão no 3º', () => {
  const p = montarPainel(vendedorForma1({ faturamentoCheio: cheioForma1 }))
  assert.deepEqual(p.manchete.map(m => m.rotulo), ['Faturamento', 'Motos vendidas', 'Comissão'])
  assert.equal(p.manchete[0].valor, 'R$ 186.300,00')
  assert.equal(p.manchete[2].valor, 'R$ 1.863,00')
  assert.equal(p.faixaComissao?.itens[2].valor, 'R$ 1.863,00')
})

test('forma 1: o trio não tem sparkline (série nula nos três cards)', () => {
  assert.deepEqual(montarPainel(vendedorForma1()).manchete.map(m => m.serie), [null, null, null])
})

test('forma 1 sem regra de moto própria: "Sem regra" no card e na faixa, nunca zero', () => {
  const p = montarPainel(vendedorForma1({ comissaoForma1: forma1({ percentual: null }) }))
  assert.equal(p.manchete[2].valor, 'Sem regra')
  assert.deepEqual(p.faixaComissao?.itens.map(i => i.valor), ['R$ 186.300,00', 'Sem regra', 'Sem regra'])
  assert.equal(p.faixaComissao?.nota, 'Sem regra de comissão de moto própria neste mês.')
})

test('forma 1 com venda zero e regra vigente: R$ 0,00 e o percentual da regra, nunca "Sem regra"', () => {
  const p = montarPainel(vendedorForma1({ comissaoForma1: forma1({ cheio: { atual: 0, anterior: 0 }, baseMesAnt: 0 }) }))
  assert.equal(p.manchete[2].valor, 'R$ 0,00')
  assert.equal(p.faixaComissao?.itens[1].valor, '1,0%')
})

test('forma 1 em período que não é mês inteiro: "Por mês" com a nota de cálculo mensal', () => {
  const p = montarPainel(vendedorForma1({ comissaoForma1: forma1({ dentroDoMes: false }) }))
  assert.equal(p.manchete[2].valor, 'Por mês')
  assert.equal(p.faixaComissao?.nota, 'A comissão é calculada por mês, como na Folha.')
})

test('forma 1: a variação compara o mesmo período de novembro, com o cheio e a regra dele (1.863 contra 1.724 = +8%)', () => {
  const card = montarPainel(vendedorForma1()).manchete[2]
  assert.equal(card.variacao?.texto, '+8%')
  assert.equal(card.comparacao, 'mesmo período de novembro')
})

test('forma 1: sem regra no mês de comparação, o card não mostra variação nem R$ 0,00 como anterior', () => {
  const card = montarPainel(vendedorForma1({ comissaoForma1: forma1({ percentualAnt: null }) })).manchete[2]
  assert.equal(card.variacao, null)
  assert.equal(card.anterior, '')
})

const estimativa = (over: Partial<{ desconto: number; vendasPendentes: number; semTaxa: string[] }> = {}) => ({ desconto: 0, vendasPendentes: 0, semTaxa: [], ...over })
const comPendente = (atual = estimativa({ desconto: 1000, vendasPendentes: 1 }), anterior = estimativa()) => ({ estimativaComissao: { atual, anterior } })
const marcados = (p: ReturnType<typeof montarPainel>) => p.faixaComissao?.itens.filter(i => i.estimada).map(i => i.rotulo)

// Fixture: líquido 183.040 − 1.000 = 182.040; comissão 1% = R$ 1.820,40; base do mês anterior 156.750 → R$ 1.567,50.
test('forma 2 com venda pendente: o líquido e a comissão descontam a taxa estimada, e a taxa mostra "estimada"', () => {
  const p = montarPainel(vendedorForma2(comPendente()))
  assert.deepEqual(itensDaFaixa(p), [
    ['Faturamento líquido', 'R$ 182.040,00'],
    ['Taxas de cartão', 'R$ 19.530,00'],
    ['Percentual da regra', '1,0%'],
    ['Comissão', 'R$ 1.820,40'],
  ])
  assert.equal(p.manchete[2].valor, 'R$ 1.820,40')
  assert.equal(p.manchete[2].estimada, true)
  assert.deepEqual(marcados(p), ['Faturamento líquido', 'Taxas de cartão', 'Comissão'])
  assert.equal(p.faixaComissao?.nota, 'Taxa de cartão estimada em 1 venda ainda não conciliada.')
})

test('forma 2 tudo conciliado: sem "estimada" e sem nota; os valores são os de hoje', () => {
  const p = montarPainel(vendedorForma2(comPendente(estimativa())))
  assert.equal(p.manchete[2].estimada, undefined)
  assert.deepEqual(marcados(p), [])
  assert.equal(p.faixaComissao?.nota, null)
  assert.equal(p.manchete[2].valor, 'R$ 1.830,40')
})

test('forma 2: a variação compara com a comissão do mês anterior já com a estimativa dele (156.750 − 500 = 156.250, a 1%)', () => {
  const p = montarPainel(vendedorForma2(comPendente(estimativa({ desconto: 1000, vendasPendentes: 1 }), estimativa({ desconto: 500, vendasPendentes: 1 }))))
  assert.equal(p.manchete[2].anterior, 'R$ 1.562,50')
})

test('forma 2: taxa de parcela sem cadastro entra na nota, junto da estimativa', () => {
  const p = montarPainel(vendedorForma2(comPendente(estimativa({ vendasPendentes: 1, semTaxa: ['13 parcelas'] }))))
  assert.equal(p.faixaComissao?.nota, 'Taxa de cartão estimada em 1 venda ainda não conciliada. Taxa não cadastrada para 13 parcelas; essas vendas ficam pelo valor cheio.')
})

test('forma 2 sem regra de moto: "Sem regra" e a nota da estimativa, na ordem', () => {
  const p = montarPainel(vendedorForma2({ ...comPendente(), comissaoForma2: forma2({ percentual: null }) }))
  assert.equal(p.manchete[2].valor, 'Sem regra')
  assert.equal(p.faixaComissao?.nota, 'Sem regra de comissão de moto própria neste mês. Taxa de cartão estimada em 1 venda ainda não conciliada.')
})

test('forma 1 nunca usa a estimativa: a faixa é a mesma com ou sem ela, e sem marca', () => {
  const comEstimativa = montarPainel(vendedorForma1(comPendente()))
  assert.deepEqual(comEstimativa.faixaComissao, montarPainel(vendedorForma1()).faixaComissao)
  assert.deepEqual(marcados(comEstimativa), [])
  assert.equal(comEstimativa.manchete[2].estimada, undefined)
})

test('simulador e card da forma 2 partem da mesma base líquida: com estimativa, a comissão do valor inicial é a do card', () => {
  const atual = estimativa({ desconto: 1000, vendasPendentes: 1 })
  const card = montarPainel(vendedorForma2(comPendente(atual))).manchete[2].valor
  const simulador = paramsDoSimulador({
    isVendedor: true, ligado: true, forma: 'forma_2', cheio: 201570,
    liquido: liquidoDaComissaoForma2(kpisForma2.faturamento, atual.desconto), regra: 1, doCadastro: 0.5,
  })
  assert.ok(simulador)
  const comissaoDoSimulador = simularGanhos(simulador.valorInicial, { percentual: simulador.percentual, fator: simulador.fatorPremiacao }, []).comissao
  assert.equal(brl(comissaoDoSimulador ?? 0), card)
})
