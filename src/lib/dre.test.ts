import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  montarDre, somarEntradas, grupoOuOutras, rotuloGrupo,
  GRUPOS_DRE, ENTRADA_VAZIA, deducoesDoFinanceiro, dreResumido, montarMatriz, receitaLiquidaDe, taxasDaReceita, destacarUltima, mesDoParametro, type EntradaDre,
} from './dre'

const valor = (linhas: ReturnType<typeof montarDre>, chave: string) =>
  linhas.find(l => l.chave === chave)?.valor

const BASE: EntradaDre = {
  receitaMotos: 1_505_190,
  receitaServicos: 15_260,
  receitaPecas: 5_644,
  taxasCartao: 38_204,
  tarifaPix: 0,
  custoPix: 0,
  cmvMotos: 915_205,
  despesasPorGrupo: { pessoal: 102_300, ocupacao: 41_200, administrativas: 31_400 },
}

test('as três receitas somam a receita bruta', () => {
  const l = montarDre(BASE)
  assert.equal(valor(l, 'receita_bruta'), 1_526_094)
})

test('receita líquida é a bruta menos as taxas de cartão', () => {
  const l = montarDre(BASE)
  assert.equal(valor(l, 'receita_liquida'), 1_526_094 - 38_204)
})

test('lucro bruto desconta o CMV das motos', () => {
  const l = montarDre(BASE)
  assert.equal(valor(l, 'lucro_bruto'), 1_526_094 - 38_204 - 915_205)
})

test('resultado operacional bate com a conta do /financeiro', () => {
  // faturamento líquido − custo − despesas. Se esta conta mudar aqui e não lá,
  // as duas telas passam a discordar do mesmo mês.
  const l = montarDre(BASE)
  const faturamentoLiquido = 1_526_094 - 38_204
  const esperado = faturamentoLiquido - 915_205 - (102_300 + 41_200 + 31_400)
  assert.equal(valor(l, 'resultado'), esperado)
  assert.equal(valor(l, 'despesas_total'), 174_900)
})

test('os oito grupos aparecem sempre, mesmo zerados', () => {
  // A visão por loja zipa as colunas pela chave: linha que some numa coluna
  // desalinha a tabela inteira.
  const l = montarDre({ ...BASE, despesasPorGrupo: {} })
  for (const g of GRUPOS_DRE) {
    const linha = l.find(x => x.chave === `despesa_${g.valor}`)
    assert.ok(linha, `faltou o grupo ${g.valor}`)
    assert.equal(linha.valor, 0)
  }
})

test('a ordem das linhas não depende dos valores', () => {
  const a = montarDre(BASE).map(l => l.chave)
  const b = montarDre(ENTRADA_VAZIA).map(l => l.chave)
  assert.deepEqual(a, b)
})

test('percentual é sobre a receita líquida', () => {
  const l = montarDre({ ...ENTRADA_VAZIA, receitaMotos: 1000, despesasPorGrupo: { pessoal: 250 } })
  assert.equal(l.find(x => x.chave === 'receita_liquida')?.percentual, 100)
  assert.equal(l.find(x => x.chave === 'despesa_pessoal')?.percentual, 25)
})

test('sem receita o percentual é zero, não infinito', () => {
  // O recorte Geral (Empresa) não tem receita — só despesa de estrutura.
  const l = montarDre({ ...ENTRADA_VAZIA, despesasPorGrupo: { administrativas: 12_000 } })
  const pessoal = l.find(x => x.chave === 'despesa_administrativas')
  assert.equal(pessoal?.percentual, 0)
  assert.equal(valor(l, 'resultado'), -12_000)
})

test('memorando não entra no resultado', () => {
  const semMemo = montarDre(BASE)
  const comMemo = montarDre({ ...BASE, memorando: { retiradasSocios: 90_000, compraMercadoria: 700_000 } })
  assert.equal(valor(comMemo, 'resultado'), valor(semMemo, 'resultado'))
  assert.equal(valor(comMemo, 'memo_retiradas'), 90_000)
})

test('memorando ausente vira zeros, não linhas faltando', () => {
  const l = montarDre(BASE)
  assert.equal(l.filter(x => x.tipo === 'memo').length, 5)
  assert.equal(valor(l, 'memo_retiradas'), 0)
  assert.equal(valor(l, 'memo_investimentos'), 0)
})

test('investimentos têm linha própria no memorando, a última, e não entram no resultado (#1006)', () => {
  const semMemo = montarDre(BASE)
  const comMemo = montarDre({ ...BASE, memorando: { investimentos: 1_500 } })
  const linha = comMemo.find(x => x.chave === 'memo_investimentos')
  assert.equal(linha?.rotulo, 'Investimentos (consórcio, aplicação)')
  assert.equal(linha?.valor, 1_500)
  assert.equal(linha?.tipo, 'memo')
  assert.equal(comMemo.at(-1)?.chave, 'memo_investimentos')
  assert.equal(valor(comMemo, 'resultado'), valor(semMemo, 'resultado'))
  assert.equal(valor(comMemo, 'despesas_total'), valor(semMemo, 'despesas_total'))
})

test('somar entradas leva os investimentos de cada lado (#1006)', () => {
  const a: EntradaDre = { ...ENTRADA_VAZIA, memorando: { investimentos: 100 } }
  const b: EntradaDre = { ...ENTRADA_VAZIA, memorando: { investimentos: 50 } }
  assert.equal(somarEntradas(a, b).memorando?.investimentos, 150)
  assert.equal(somarEntradas(a, ENTRADA_VAZIA).memorando?.investimentos, 100)
})

test('somar entradas acumula receita, custo e cada grupo', () => {
  const a: EntradaDre = { ...ENTRADA_VAZIA, receitaMotos: 100, cmvMotos: 60, despesasPorGrupo: { pessoal: 10 } }
  const b: EntradaDre = { ...ENTRADA_VAZIA, receitaMotos: 200, cmvMotos: 130, despesasPorGrupo: { pessoal: 5, ocupacao: 7 } }
  const r = somarEntradas(a, b)
  assert.equal(r.receitaMotos, 300)
  assert.equal(r.cmvMotos, 190)
  assert.deepEqual(r.despesasPorGrupo, { pessoal: 15, ocupacao: 7 })
})

test('somar mantém o resultado igual à soma dos resultados', () => {
  const a: EntradaDre = { ...ENTRADA_VAZIA, receitaMotos: 1000, cmvMotos: 600, despesasPorGrupo: { pessoal: 100 } }
  const b: EntradaDre = { ...ENTRADA_VAZIA, receitaMotos: 500, cmvMotos: 300, despesasPorGrupo: { ocupacao: 50 } }
  const rA = valor(montarDre(a), 'resultado')!
  const rB = valor(montarDre(b), 'resultado')!
  assert.equal(valor(montarDre(somarEntradas(a, b)), 'resultado'), rA + rB)
})

test('categoria sem grupo cai em Outras em vez de sumir', () => {
  assert.equal(grupoOuOutras(null), 'outras')
  assert.equal(grupoOuOutras(''), 'outras')
  assert.equal(grupoOuOutras('grupo_que_nao_existe'), 'outras')
  assert.equal(grupoOuOutras('pessoal'), 'pessoal')
})

test('rótulo desconhecido não vira vazio', () => {
  assert.equal(rotuloGrupo('pessoal'), 'Pessoal')
  assert.equal(rotuloGrupo('zzz'), 'zzz')
})

test('a matriz alinha as mesmas linhas em todas as colunas', () => {
  const linhas = montarMatriz([
    { chave: 'a', rotulo: 'Loja A', entrada: { ...ENTRADA_VAZIA, receitaMotos: 1000, despesasPorGrupo: { pessoal: 100 } } },
    { chave: 'b', rotulo: 'Loja B', entrada: { ...ENTRADA_VAZIA, receitaMotos: 500, despesasPorGrupo: { ocupacao: 50 } } },
  ])
  const pessoal = linhas.find(l => l.chave === 'despesa_pessoal')
  assert.deepEqual(pessoal?.valores, [100, 0])
  const ocupacao = linhas.find(l => l.chave === 'despesa_ocupacao')
  assert.deepEqual(ocupacao?.valores, [0, 50])
  // toda linha tem um valor por coluna, sem buraco
  for (const l of linhas) assert.equal(l.valores.length, 2)
})

test('matriz sem coluna nenhuma é lista vazia, não estouro', () => {
  assert.deepEqual(montarMatriz([]), [])
})

// Decisão do Luis (#51): a tarifa do Pix da maquininha Mercado Pago é linha própria, não taxa de cartão.
test('tarifa do PIX na maquininha é linha própria logo após as taxas de cartão e sai da receita líquida', () => {
  const l = montarDre({ ...BASE, tarifaPix: 1_250 })
  const chaves = l.map(x => x.chave)
  assert.equal(chaves[chaves.indexOf('taxas_cartao') + 1], 'tarifa_pix')
  const linha = l.find(x => x.chave === 'tarifa_pix')
  assert.equal(linha?.rotulo, '(−) Tarifa do PIX na maquininha')
  assert.equal(linha?.tipo, 'deducao')
  assert.equal(valor(l, 'taxas_cartao'), 38_204)
  assert.equal(valor(l, 'tarifa_pix'), 1_250)
  assert.equal(valor(l, 'receita_liquida'), 1_526_094 - 38_204 - 1_250)
})

test('somar entradas soma a tarifa do PIX', () => {
  const soma = somarEntradas({ ...BASE, tarifaPix: 100 }, { ...BASE, tarifaPix: 25 })
  assert.equal(soma.tarifaPix, 125)
})

test('taxas da receita: a parte Pix do bruto − líquido das motos e das outras receitas vira tarifa', () => {
  assert.deepEqual(
    taxasDaReceita({ brutoMotos: 10_000, liquidoMotos: 9_796, tarifaPixMotos: 4, taxaCartaoOutras: 9, tarifaPixOutras: 5, custoPixMotos: 0, custoPixOutras: 0 }),
    { taxasCartao: 209, tarifaPix: 9, custoPix: 0 },
  )
})

test('taxas da receita sem resíduo de ponto flutuante quando o recorte só tem Pix com centavos', () => {
  // 1000,56 − 1000,19 − 0,37 em float dá −1,09e−13: a tela mostraria "−R$ 0,00" em vez de zero.
  assert.deepEqual(
    taxasDaReceita({ brutoMotos: 1000.56, liquidoMotos: 1000.19, tarifaPixMotos: 0.37, taxaCartaoOutras: 0, tarifaPixOutras: 0, custoPixMotos: 0, custoPixOutras: 0 }),
    { taxasCartao: 0, tarifaPix: 0.37, custoPix: 0 },
  )
  assert.deepEqual(
    taxasDaReceita({ brutoMotos: 0.3, liquidoMotos: 0.1, tarifaPixMotos: 0.1, taxaCartaoOutras: 0.1, tarifaPixOutras: 0.2, custoPixMotos: 0, custoPixOutras: 0 }),
    { taxasCartao: 0.2, tarifaPix: 0.3, custoPix: 0 },
  )
})

// #93 (decisão do Luis registrada na #93): o custo do PIX do banco é linha própria no DRE, fora das taxas de cartão.
test('taxas da receita: o custo do PIX das motos sai do bruto − líquido e vira linha própria; a soma bate', () => {
  const r = taxasDaReceita({ brutoMotos: 18_500, liquidoMotos: 17_868, tarifaPixMotos: 0, custoPixMotos: 20, custoPixOutras: 0, taxaCartaoOutras: 0, tarifaPixOutras: 0 })
  assert.deepEqual(r, { taxasCartao: 612, tarifaPix: 0, custoPix: 20 })
  assert.equal(r.taxasCartao + r.tarifaPix + r.custoPix, 18_500 - 17_868)
})

test('custo do PIX é linha própria logo após a tarifa do PIX na maquininha e sai da receita líquida', () => {
  const l = montarDre({ ...BASE, tarifaPix: 1_250, custoPix: 320 })
  const chaves = l.map(x => x.chave)
  assert.equal(chaves[chaves.indexOf('tarifa_pix') + 1], 'custo_pix')
  const linha = l.find(x => x.chave === 'custo_pix')
  assert.deepEqual([linha?.rotulo, linha?.tipo, linha?.valor], ['(−) Custo do PIX', 'deducao', 320])
  assert.equal(valor(l, 'receita_liquida'), 1_526_094 - 38_204 - 1_250 - 320)
  assert.equal(somarEntradas({ ...BASE, custoPix: 100 }, { ...BASE, custoPix: 25 }).custoPix, 125)
})

// Fechamento (#93, C1): o DRE resumido sai das linhas do DRE; nenhuma dedução nova fica de fora e a conta fecha.
test('DRE resumido: as linhas de primeiro nível do DRE, com o custo do PIX, e a receita líquida fecha', () => {
  const r = dreResumido(montarDre({ ...BASE, tarifaPix: 10, custoPix: 57.98 }))
  assert.deepEqual(r.map(l => l.chave),
    ['receita_bruta', 'taxas_cartao', 'tarifa_pix', 'custo_pix', 'receita_liquida', 'cmv', 'lucro_bruto', 'despesas_total', 'resultado'])
  const v = (k: string) => r.find(l => l.chave === k)!.valor
  const deducoes = r.slice(1, r.findIndex(l => l.chave === 'receita_liquida')).filter(l => l.deducao).reduce((a, l) => a + l.valor, 0)
  assert.equal(v('receita_bruta') - deducoes, v('receita_liquida'))
  assert.deepEqual(r.find(l => l.chave === 'custo_pix'), { chave: 'custo_pix', rotulo: '(−) Custo do PIX', deducao: true, valor: 57.98 })
})

// #94 (decisão do Luis registrada na #94): o custo do PIX de OS e peça entra na mesma linha, junto do das motos.
test('taxas da receita: o custo do PIX de OS e peça soma na linha do custo do PIX, sem mexer na taxa de cartão', () => {
  assert.deepEqual(
    taxasDaReceita({ brutoMotos: 10_000, liquidoMotos: 9_776, tarifaPixMotos: 4, custoPixMotos: 20, taxaCartaoOutras: 9, tarifaPixOutras: 5, custoPixOutras: 4.4 }),
    { taxasCartao: 209, tarifaPix: 9, custoPix: 24.4 },
  )
})

// #94: o Faturamento Líquido do Financeiro e a receita líquida do DRE são a mesma conta; o card conta os PIX de motos e
// das outras receitas.
test('deduções do Financeiro: o líquido desconta cartão, tarifa e custo do PIX (motos e outras), e a contagem soma as duas', () => {
  const d = deducoesDoFinanceiro({
    faturamentoBruto: 11_300, brutoMotos: 10_000, liquidoMotos: 9_776, tarifaPixMotos: 4, custoPixMotos: 20,
    taxaCartaoOutras: 9, tarifaPixOutras: 5, custoPixOutras: 4.4, qtdPixMotos: 3, qtdPixOutras: 2,
  })
  assert.deepEqual(d, { taxasCartao: 209, tarifaPix: 9, custoPix: 24.4, qtdPix: 5, faturamentoLiquido: 11_057.6 })
})

test('receita líquida do DRE pela mesma conta: bruto − cartão − tarifa − custo do PIX', () => {
  const linhas = montarDre({ ...BASE, receitaMotos: 1_000, receitaServicos: 0, receitaPecas: 0, taxasCartao: 30, tarifaPix: 2, custoPix: 1.5 })
  assert.equal(valor(linhas, 'receita_liquida'), receitaLiquidaDe(1_000, { taxasCartao: 30, tarifaPix: 2, custoPix: 1.5 }))
  assert.equal(receitaLiquidaDe(1_000, { taxasCartao: 30, tarifaPix: 2, custoPix: 1.5 }), 966.5)
})

// #705: a última coluna se destaca com Todas as lojas (TOTAL no Por loja, mês corrente na Evolução). Com uma loja
// escolhida, o Por loja não destaca (a coluna é a da loja) e a Evolução destaca o mês corrente.
test('Por loja: com Todas as lojas a última coluna (o TOTAL) se destaca; com uma loja escolhida, não', () => {
  assert.equal(destacarUltima('lojas', null), true)
  assert.equal(destacarUltima('lojas', 'loja-1'), false)
})

test('Evolução: a última coluna (o mês corrente) se destaca com Todas as lojas e com uma loja escolhida', () => {
  assert.equal(destacarUltima('evolucao', null), true)
  assert.equal(destacarUltima('evolucao', 'loja-1'), true)
})

// #705: mês fora de 1 a 12 ("2026-13", "2026-00") e vazio, ausente ou lixo caem no padrão recebido.
test('mesDoParametro: "AAAA-MM" válido vira ano e mês; qualquer outra coisa cai no padrão recebido', () => {
  assert.deepEqual(mesDoParametro('2026-10', '2026-12'), { ano: 2026, mes: 10, texto: '2026-10' })
  for (const ruim of ['2026-13', '2026-00', '2026-8', '', undefined, 'lixo']) {
    assert.deepEqual(mesDoParametro(ruim, '2026-12'), { ano: 2026, mes: 12, texto: '2026-12' }, `entrada: ${ruim}`)
  }
})
