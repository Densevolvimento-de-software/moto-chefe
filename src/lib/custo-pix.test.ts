// Custo do PIX (#89): o banco credita o valor do PIX menos a porcentagem do grupo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisoDeCustoAlto, coberturaComEstaVenda, creditoDoPix, custoDaBuscaDePix, custoDaForcadaQueConta, custoDoPixForcado, textoDoCustoDaForcada, esperadoComTaxa, esperadosDoPix, custoDoPixRecebido, custoDoPixVinculado, custoPixDoCampo, lerCustoPixTaxa, lerValorRecebido, percentualDoBruto, percentualDoPix, pixDoSimulador, taxaDoPix, taxasQueValem, type ContaComPix, type CustosDoPix } from './custo-pix'

test('crédito de R$ 9.980,00 com 0,20%: o PIX foi de R$ 10.000,00 e custou R$ 20,00', () => {
  assert.deepEqual(custoDoPixRecebido(9980, 0.002), { bruto: 10000, custo: 20 })
})

test('PIX de R$ 10.000,00 com 0,20%: custa R$ 20,00 e entram R$ 9.980,00', () => {
  assert.deepEqual(creditoDoPix(10000, 0.002), { custo: 20, entra: 9980 })
})

test('custo 0: o PIX entra inteiro', () => {
  assert.deepEqual(custoDoPixRecebido(9980, 0), { bruto: 9980, custo: 0 })
  assert.deepEqual(creditoDoPix(10000, 0), { custo: 0, entra: 10000 })
})

test('valores quebrados arredondam ao centavo', () => {
  // 1.234,56 ÷ 0,998 = 1.237,0341...; 333,33 × 0,9985 = 332,830005
  assert.deepEqual(custoDoPixRecebido(1234.56, 0.002), { bruto: 1237.03, custo: 2.47 })
  assert.deepEqual(creditoDoPix(333.33, 0.0015), { custo: 0.5, entra: 332.83 })
})

test('lerCustoPixTaxa: aceita de 0 até menos de 100%', () => {
  assert.equal(lerCustoPixTaxa('0'), 0)
  assert.equal(lerCustoPixTaxa('0.002'), 0.002)
  assert.equal(lerCustoPixTaxa('0.999999'), 0.999999)
  assert.equal(lerCustoPixTaxa(0.002), 0.002)
})

test('lerCustoPixTaxa: recusa 100% ou mais, negativo, vazio e o que não é número', () => {
  for (const v of ['1', '1.5', '-0.001', '', ' ', 'abc', 'Infinity', NaN, null, undefined, {}, ['0.002']]) {
    assert.equal(lerCustoPixTaxa(v), null, String(v))
  }
})

test('lerCustoPixTaxa: arredonda às 6 casas do banco antes de conferir a faixa', () => {
  // 0,14% digitado vira 0.14 / 100 = 0.0014000000000000002 no ponto flutuante
  assert.equal(lerCustoPixTaxa(String(0.14 / 100)), 0.0014)
  // o banco gravaria 1.000000, que a check da coluna recusa
  assert.equal(lerCustoPixTaxa('0.9999999'), null)
})

test('taxa de 100% ou mais não tem valor do PIX que pague: fica sem custo', () => {
  assert.deepEqual(custoDoPixRecebido(9980, 1), { bruto: 9980, custo: 0 })
  assert.deepEqual(custoDoPixRecebido(9980, 1.5), { bruto: 9980, custo: 0 })
})

test('custoPixDoCampo: o texto do campo, em %, vira a fração; vazio vale 0', () => {
  assert.equal(custoPixDoCampo(''), 0)
  assert.equal(custoPixDoCampo('  '), 0)
  assert.equal(custoPixDoCampo('0,20'), 0.002)
  assert.equal(custoPixDoCampo('0.2'), 0.002)
  assert.equal(custoPixDoCampo('99,99'), 0.9999)
})

// #108: '0.020' era lido como milhar (20%).
test('custoPixDoCampo: ponto decimal com zero à esquerda não vira milhar', () => {
  assert.equal(custoPixDoCampo('0.020'), 0.0002)
  assert.equal(custoPixDoCampo('0.200'), 0.002)
})

test('custoPixDoCampo: ilegível ou fora da faixa é null', () => {
  for (const texto of ['abc', '0,2%', '100', '1.000', '-1']) assert.equal(custoPixDoCampo(texto), null, texto)
})

// #90: o que se grava no PIX recebido ao vincular. Só PIX tem custo; TED e linha antiga sem tipo entram inteiras.
test('custoDoPixVinculado: PIX creditado R$ 9.980,00 com 0,20% grava bruto R$ 10.000,00, custo R$ 20,00 e a taxa', () => {
  assert.deepEqual(custoDoPixVinculado('PIX', 9980, 0.002), { valorBruto: 10000, custoPix: 20, custoPixTaxa: 0.002 })
})

test('custoDoPixVinculado: TED, linha sem tipo e grupo sem custo gravam o crédito inteiro, custo 0 e taxa 0', () => {
  for (const [tipo, taxa] of [['TED', 0.002], [null, 0.002], ['PIX', 0]] as const) {
    assert.deepEqual(custoDoPixVinculado(tipo, 9980, taxa), { valorBruto: 9980, custoPix: 0, custoPixTaxa: 0 }, `${tipo} ${taxa}`)
  }
})

// #92: forçada de PIX. Decisão do Luis registrada na #92: custo = o que o pagamento esperava − o que entrou, nunca negativo.
test('lerValorRecebido: número positivo em centavos; o resto é null', () => {
  assert.equal(lerValorRecebido(9980), 9980)
  assert.equal(lerValorRecebido(9970.015), 9970.02)
  for (const v of [0, -1, 0.004, NaN, Infinity, '9980', null, undefined, {}]) assert.equal(lerValorRecebido(v), null, String(v))
})

test('custoDoPixForcado: custo é a base menos o que entrou; a taxa é a efetiva', () => {
  assert.deepEqual(custoDoPixForcado(10000, 9980), { valorBruto: 10000, custoPix: 20, custoPixTaxa: 0.002 })
  assert.deepEqual(custoDoPixForcado(10000, 9970.02), { valorBruto: 10000, custoPix: 29.98, custoPixTaxa: 0.002998 })
})

test('custoDoPixForcado: entrou o valor cheio ou mais, custo 0', () => {
  assert.deepEqual(custoDoPixForcado(10000, 10000), { valorBruto: 10000, custoPix: 0, custoPixTaxa: 0 })
  assert.deepEqual(custoDoPixForcado(10000, 10050), { valorBruto: 10000, custoPix: 0, custoPixTaxa: 0 })
})

test('esperadoComTaxa: o crédito esperado com custo; sem custo, nenhum', () => {
  assert.equal(esperadoComTaxa(10000, 0.002), 9980)
  assert.equal(esperadoComTaxa(600, 0.002), 598.8)
  assert.equal(esperadoComTaxa(10000, 0), null)
})

// #92, decisão do Luis registrada na #92: custo da forçada acima de 1% do pagamento avisa (não bloqueia).
test('avisoDeCustoAlto: acima de 1% avisa com o custo e o do grupo; até 1% não avisa', () => {
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 5990), 0.002),
    'Custo de 40,10% bem acima do custo do PIX do grupo (0,20%). Confira o valor que entrou.')
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 9900), 0.002), null, 'exatamente 1%')
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 9899), 0), 'Custo de 1,01% bem acima do custo do PIX do grupo (0,00%). Confira o valor que entrou.')
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 9980), 0.002), null)
})

// #634 PR8b: no fluxo por conta o custo muda de conta para conta; o resto do grupo é o custo do grupo (Precificação).
const comContas = (doGrupo: number, contas: Record<string, number>, comPix: number[]): CustosDoPix =>
  ({ doGrupo, porConta: new Map(Object.entries(contas)), comPix: comPix.map(taxa => ({ banco: 'Banco A', final: '1234', taxa })) })
const foraDoFluxo = (doGrupo: number): CustosDoPix => ({ doGrupo, porConta: null, comPix: [] })

test('taxaDoPix: a da conta do PIX no fluxo por conta; sem linha da conta ou fora do fluxo, a do grupo', () => {
  const custos = comContas(0.005, { x: 0.002, y: 0 }, [0.002])
  assert.deepEqual([taxaDoPix(custos, 'x'), taxaDoPix(custos, 'y'), taxaDoPix(custos, 'sem-linha')], [0.002, 0, 0.005])
  assert.equal(taxaDoPix(foraDoFluxo(0.005), 'x'), 0.005)
})

test('custoDaBuscaDePix: custo igual nas contas com PIX é o de hoje; diferente tira o esperado e fica o maior custo', () => {
  assert.deepEqual(custoDaBuscaDePix(10000, foraDoFluxo(0.002)), { esperado: 9980, taxa: 0.002, custosDiferentes: false, taxaDasContas: false }, 'fora do fluxo: o do grupo')
  assert.deepEqual(custoDaBuscaDePix(10000, foraDoFluxo(0)), { esperado: null, taxa: 0, custosDiferentes: false, taxaDasContas: false }, 'sem custo: como hoje')
  assert.deepEqual(custoDaBuscaDePix(10000, comContas(0.005, {}, [])), { esperado: 9950, taxa: 0.005, custosDiferentes: false, taxaDasContas: false }, 'no fluxo sem conta com PIX: o do grupo')
  assert.deepEqual(custoDaBuscaDePix(10000, comContas(0.005, { x: 0.002, y: 0.002, n: 0 }, [0.002, 0.002])), { esperado: 9980, taxa: 0.002, custosDiferentes: false, taxaDasContas: true }, 'a conta com "Não" não conta; a taxa é das contas, não a do grupo')
  assert.deepEqual(custoDaBuscaDePix(10000, comContas(0.005, { x: 0.002, y: 0, z: 0.003 }, [0.002, 0, 0.003])), { esperado: null, taxa: 0.003, custosDiferentes: true, taxaDasContas: true })
})

test('esperadosDoPix: o crédito de cada conta para um PIX de `valor`; só entra a que difere do esperado do grupo', () => {
  assert.deepEqual(esperadosDoPix(10000, comContas(0.005, { x: 0.002, y: 0, z: 0.005 }, [])), { doGrupo: 9950, porConta: [['x', 9980], ['y', 10000]] })
  assert.deepEqual(esperadosDoPix(10000, comContas(0, { x: 0, y: 0 }, [])), { doGrupo: 10000, porConta: [] }, 'tudo sem custo: nenhuma exceção')
  assert.deepEqual(esperadosDoPix(10000, foraDoFluxo(0.002)), { doGrupo: 9980, porConta: [] })
})

test('avisoDeCustoAlto com contas de custos diferentes: compara com o maior custo das contas', () => {
  const diferentes = { custosDiferentes: true, taxaDasContas: true }
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 5990), 0.003, diferentes),
    'Custo de 40,10% bem acima do maior custo do PIX das contas (0,30%). Confira o valor que entrou.')
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 9980), 0.003, diferentes), null)
})

// Achado U1 do #1031: a taxa que a busca devolve nem sempre é a do grupo; o aviso nomeia de onde ela veio.
test('avisoDeCustoAlto: a taxa das contas (iguais entre si, diferente da do grupo) é chamada de custo das contas; a do grupo, do grupo', () => {
  const dasContas = { custosDiferentes: false, taxaDasContas: true }
  const doGrupo = { custosDiferentes: false, taxaDasContas: false }
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 5990), 0.002, dasContas),
    'Custo de 40,10% bem acima do custo do PIX das contas (0,20%). Confira o valor que entrou.')
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 5990), 0.005, doGrupo),
    'Custo de 40,10% bem acima do custo do PIX do grupo (0,50%). Confira o valor que entrou.')
  assert.equal(avisoDeCustoAlto(custoDoPixForcado(10000, 9980), 0.002, dasContas), null)
})

// O que o servidor devolve, fim a fim na lib: contas iguais a 0,2% com o grupo a 0,5% dão o aviso "das contas (0,20%)".
test('busca e aviso juntos: contas "Sim" iguais a 0,2% com o grupo a 0,5% avisam com o custo das contas; fora do fluxo ou sem conta "Sim", com o do grupo', () => {
  const aviso = (custos: CustosDoPix) => {
    const { taxa, custosDiferentes, taxaDasContas } = custoDaBuscaDePix(10000, custos)
    return avisoDeCustoAlto(custoDoPixForcado(10000, 5990), taxa, { custosDiferentes, taxaDasContas })
  }
  assert.equal(aviso(comContas(0.005, { x: 0.002, y: 0.002 }, [0.002, 0.002])),
    'Custo de 40,10% bem acima do custo do PIX das contas (0,20%). Confira o valor que entrou.')
  assert.equal(aviso(foraDoFluxo(0.005)), 'Custo de 40,10% bem acima do custo do PIX do grupo (0,50%). Confira o valor que entrou.', 'fora do fluxo')
  assert.equal(aviso(comContas(0.005, { n: 0 }, [])), 'Custo de 40,10% bem acima do custo do PIX do grupo (0,50%). Confira o valor que entrou.', 'sem conta "Sim"')
})

// #634 PR9: o Simulador usa a mesma decisão de "custos diferentes" da busca (`taxasQueValem`) e só pergunta a conta quando os custos diferem.
const conta = (banco: string, final: string | null, taxa: number): ContaComPix => ({ banco, final, taxa })
const comContasDoPix = (doGrupo: number, comPix: ContaComPix[]): CustosDoPix => ({ doGrupo, porConta: new Map(comPix.map((c, i) => [`c${i}`, c.taxa])), comPix })

test('taxasQueValem: as taxas das contas com "Sim" ou, sem nenhuma, a do grupo; diferentes só com mais de um valor', () => {
  assert.deepEqual(taxasQueValem(foraDoFluxo(0.005)), { taxas: [0.005], dasContas: false, diferentes: false })
  assert.deepEqual(taxasQueValem(comContasDoPix(0.005, [])), { taxas: [0.005], dasContas: false, diferentes: false })
  assert.deepEqual(taxasQueValem(comContasDoPix(0.005, [conta('Banco A', '1111', 0.002), conta('Banco B', '2222', 0.002)])), { taxas: [0.002, 0.002], dasContas: true, diferentes: false })
  assert.deepEqual(taxasQueValem(comContasDoPix(0.005, [conta('Banco A', '1111', 0.002), conta('Banco B', '2222', 0)])), { taxas: [0.002, 0], dasContas: true, diferentes: true })
})

test('pixDoSimulador: fora do fluxo ou sem conta com "Sim", o custo do grupo, sem pergunta', () => {
  assert.deepEqual(pixDoSimulador(foraDoFluxo(0.005)), { taxa: 0.005 })
  assert.deepEqual(pixDoSimulador(comContasDoPix(0.005, [])), { taxa: 0.005 })
})

test('pixDoSimulador: contas com o mesmo custo, mesmo diferente do grupo, valem esse custo e não perguntam nada', () => {
  assert.deepEqual(pixDoSimulador(comContasDoPix(0.005, [conta('Banco A', '1111', 0.002)])), { taxa: 0.002 })
  assert.deepEqual(pixDoSimulador(comContasDoPix(0.005, [conta('Banco A', '1111', 0.002), conta('Banco B', '2222', 0.002)])), { taxa: 0.002 })
  assert.deepEqual(pixDoSimulador(comContasDoPix(0.005, [conta('Banco A', '1111', 0), conta('Banco B', '2222', 0)])), { taxa: 0 })
})

test('pixDoSimulador: custos diferentes listam as contas, com final e custo primeiro e o banco por último, pelo banco; o custo do grupo não vira opção', () => {
  const r = pixDoSimulador(comContasDoPix(0.005, [conta('Banco B', '2222', 0), conta('Banco A', '1111', 0.002), conta('Banco A', '0999', 0.0035)]))
  assert.deepEqual(r, { contas: [
    { rotulo: 'final 0999 · custo 0,35% · Banco A', taxa: 0.0035 },
    { rotulo: 'final 1111 · custo 0,20% · Banco A', taxa: 0.002 },
    { rotulo: 'final 2222 · custo 0,00% · Banco B', taxa: 0 },
  ] })
})

test('pixDoSimulador: duas contas de mesmo custo aparecem as duas, e a conta sem final sai só com o custo e o banco', () => {
  const r = pixDoSimulador(comContasDoPix(0, [conta('Banco A', '1111', 0.002), conta('Banco B', null, 0.002), conta('Banco C', '3333', 0)]))
  assert.deepEqual(r, { contas: [
    { rotulo: 'final 1111 · custo 0,20% · Banco A', taxa: 0.002 },
    { rotulo: 'custo 0,20% · Banco B', taxa: 0.002 },
    { rotulo: 'final 3333 · custo 0,00% · Banco C', taxa: 0 },
  ] })
})

test('percentualDoBruto: pt-BR, uma a duas casas (o custo do PIX costuma ficar abaixo de 0,1%)', () => {
  assert.deepEqual([percentualDoBruto(9_874.2, 400_000), percentualDoBruto(318.4, 400_000), percentualDoBruto(10, 1_000)], ['2,47%', '0,08%', '1,0%'])
})

test('percentualDoPix: duas a quatro casas, vírgula', () => {
  assert.deepEqual([0.002, 0.002998, 0.401].map(percentualDoPix), ['0,20%', '0,2998%', '40,10%'])
})

// Decisão 10 do Luis (#93): da forçada de PIX só deixa de contar a parte coberta pelo PIX com custo ligado ao pedido.
// Fração coberta = min(1, PIX do pedido / forçadas do pedido); conta = custo gravado × (1 − fração), ao centavo.
test('custoDaForcadaQueConta: PIX do pedido cobre 10% das forçadas, a forçada de R$ 20 conta R$ 18', () => {
  assert.deepEqual(custoDaForcadaQueConta(20, { pixDoPedido: 1000, pixDasVendas: 10_000 }), { conta: 18, coberto: 2 })
})

test('custoDaForcadaQueConta: PIX do pedido igual ou maior que as forçadas, nada conta (o efeito do B6)', () => {
  assert.deepEqual(custoDaForcadaQueConta(20, { pixDoPedido: 10_000, pixDasVendas: 10_000 }), { conta: 0, coberto: 20 })
  assert.deepEqual(custoDaForcadaQueConta(20, { pixDoPedido: 12_000, pixDasVendas: 10_000 }), { conta: 0, coberto: 20 })
})

test('custoDaForcadaQueConta: sem PIX com custo no pedido (desvinculado), conta o custo inteiro; sem base, também', () => {
  assert.deepEqual(custoDaForcadaQueConta(20, { pixDoPedido: 0, pixDasVendas: 10_000 }), { conta: 20, coberto: 0 })
  assert.deepEqual(custoDaForcadaQueConta(0, { pixDoPedido: 1000, pixDasVendas: 0 }), { conta: 0, coberto: 0 })
})

test('custoDaForcadaQueConta: duas vendas do pedido dividem a mesma fração, proporcional a cada forçada', () => {
  const pedido = { pixDoPedido: 5000, pixDasVendas: 6000 + 4000 }
  assert.deepEqual([custoDaForcadaQueConta(12, pedido), custoDaForcadaQueConta(8, pedido)], [{ conta: 6, coberto: 6 }, { conta: 4, coberto: 4 }])
})

test('custoDaForcadaQueConta: ao centavo, conta + coberto é o custo gravado e a soma do que conta não passa do gravado', () => {
  const gravados = [0.05, 0.03, 19.99, 0.01]
  const pedido = { pixDoPedido: 1, pixDasVendas: 3 }
  const partes = gravados.map(g => custoDaForcadaQueConta(g, pedido))
  partes.forEach((p, i) => {
    assert.equal(Math.round((p.conta + p.coberto) * 100), Math.round(gravados[i] * 100), `forçada ${i}`)
    assert.ok(p.conta >= 0 && p.conta <= gravados[i], `forçada ${i}: ${p.conta}`)
    assert.equal(Math.round(p.conta * 100), p.conta * 100, `forçada ${i} em centavos`)
  })
  assert.ok(partes.reduce((s, p) => s + p.conta, 0) <= gravados.reduce((s, g) => s + g, 0))
})

// Decisão 11 do Luis (#93): a linha da forçada na aba Pagamento mostra o custo que conta, pela mesma conta.
test('textoDoCustoDaForcada: o que conta, a parte do PIX do pedido, ou nada quando não há custo', () => {
  const sp = (t: string | null) => t?.replace(/\s/g, ' ') ?? null
  assert.equal(sp(textoDoCustoDaForcada({ conta: 18, coberto: 2 })), 'Custo do PIX R$ 18,00 (R$ 2,00 já entra pelo PIX do pedido)')
  assert.equal(sp(textoDoCustoDaForcada({ conta: 0, coberto: 20 })), 'Custo já entra pelo PIX do pedido')
  assert.equal(sp(textoDoCustoDaForcada({ conta: 20, coberto: 0 })), 'Custo do PIX R$ 20,00')
  assert.equal(textoDoCustoDaForcada({ conta: 0, coberto: 0 }), null)
})

// C1 da revisão: tela e líquido contam em centavos inteiros, meio centavo para cima; no empate os dois dão o mesmo.
test('custoDaForcadaQueConta: no empate de meio centavo arredonda para cima, como o SQL do líquido', () => {
  assert.deepEqual(custoDaForcadaQueConta(2.01, { pixDoPedido: 1, pixDasVendas: 2 }), { conta: 1.01, coberto: 1 })
  assert.deepEqual(custoDaForcadaQueConta(0.05, { pixDoPedido: 5, pixDasVendas: 10 }), { conta: 0.03, coberto: 0.02 })
})

// Decisão 13 do Luis (#93): F é a soma dos pagamentos PIX de todas as vendas do pedido, forçados ou não: as das
// outras vendas vêm do servidor; as desta, dos pagamentos. Uma função só para a tela e o teste de paridade.
test('coberturaComEstaVenda: soma os pagamentos PIX das outras vendas e desta, forçados ou não; cartão fica de fora', () => {
  const pgtos = [{ tipo: 'pix', valor: 4000, conciliadoManual: FORCADA(4000, 8) }, { tipo: 'pix', valor: 500 }, { tipo: 'cartao_credito', valor: 300 }]
  assert.deepEqual(coberturaComEstaVenda({ pixDoPedido: 1000, pixDasOutras: 6000 }, pgtos), { pixDoPedido: 1000, pixDasVendas: 10_500 })
  assert.deepEqual(coberturaComEstaVenda(null, pgtos), { pixDoPedido: 0, pixDasVendas: 4500 })
})

test('decisão 13: venda com 2 PIX de 5.000, um forçado (custo 10), PIX de 5.000 no pedido: a forçada conta 5; as duas forçadas, igual', () => {
  const umForcado = [{ tipo: 'pix', valor: 5000, conciliadoManual: FORCADA(5000, 10) }, { tipo: 'pix', valor: 5000 }]
  assert.deepEqual(custoDaForcadaQueConta(10, coberturaComEstaVenda({ pixDoPedido: 5000, pixDasOutras: 0 }, umForcado)), { conta: 5, coberto: 5 })
  const doisForcados = [{ tipo: 'pix', valor: 5000, conciliadoManual: FORCADA(5000, 10) }, { tipo: 'pix', valor: 5000, conciliadoManual: FORCADA(5000, 10) }]
  const cob = coberturaComEstaVenda({ pixDoPedido: 5000, pixDasOutras: 0 }, doisForcados)
  assert.deepEqual([custoDaForcadaQueConta(10, cob), custoDaForcadaQueConta(10, cob)], [{ conta: 5, coberto: 5 }, { conta: 5, coberto: 5 }])
})

const FORCADA = (valorBruto: number, custoPix: number) => ({ motivo: 'x', porId: 'u', porNome: 'U', em: '2026-11-20T12:00:00.000Z',
  pix: { valorRecebido: valorBruto - custoPix, valorBruto, custoPix, custoPixTaxa: custoPix / valorBruto } })
