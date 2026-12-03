import { test } from 'node:test'
import assert from 'node:assert/strict'
import { escopoDaTela, montarPainel, serieDaTendencia, variacao, visaoDoPainel, type EntradaPainel } from './dashboard-painel'

const kpis = { totalVendas: 9, faturamento: 101931, estoque: 4, valorEstoque: 0, transferenciasPendentes: 0, garantiasAtivas: 0, osAbertas: 7 }
const kpisAnt = { ...kpis, totalVendas: 3, faturamento: 29980 }
const base: EntradaPainel = {
  kpis, kpisAnt, papel: 'admin_socio', isVendedor: false, motoMaisVendida: { modelo: 'JET', total: 2 },
  conciliacaoPendentes: 0, faturamentoOS: { servicos: 0, pecas: 0 }, faixasOTE: [],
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
