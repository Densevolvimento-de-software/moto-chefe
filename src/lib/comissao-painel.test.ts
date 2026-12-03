import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RegraFolha } from './folha'
import { calcularComissaoForma2, mesDeReferencia, mesmoPeriodoNoMesAnterior, percentualDaComissao, textoMesmoPeriodo } from './comissao-painel'
import { calcularRegrasFolha } from './folha'
import { centavos } from './centavos'

const regra = (over: Partial<RegraFolha>): RegraFolha => ({
  id: 'r', usuarioId: 'u', tipo: 'comissao', base: 'proprias_motos', percentual: '1.000',
  vigenciaInicio: null, vigenciaFim: null, descricao: null, ...over,
})

test('período que começa no dia 1 e fica num só mês mostra a comissão do mês (padrão do painel: dia 1 até hoje)', () => {
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-12-01', dataFim: '2026-12-03' }, '2026-12'), { mes: '2026-12', dentroDoMes: true })
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-11-01', dataFim: '2026-11-30' }, '2026-12'), { mes: '2026-11', dentroDoMes: true })
})

test('período que começa depois do dia 1 (dia 5 até hoje) não mostra a comissão: usa o mês de hoje e avisa', () => {
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-12-05', dataFim: '2026-12-10' }, '2026-12'), { mes: '2026-12', dentroDoMes: false })
})

test('período que atravessa dois meses não mostra a comissão, mesmo começando no dia 1', () => {
  assert.deepEqual(mesDeReferencia({ dataInicio: '2026-11-01', dataFim: '2026-12-03' }, '2026-12'), { mes: '2026-12', dentroDoMes: false })
})

test('período de dia 1 a 28 de fevereiro bissexto fica num só mês; semana avulsa no meio do mês não', () => {
  assert.equal(mesDeReferencia({ dataInicio: '2028-02-01', dataFim: '2028-02-28' }, '2026-12').dentroDoMes, true)
  assert.equal(mesDeReferencia({ dataInicio: '2026-12-08', dataFim: '2026-12-14' }, '2026-12').dentroDoMes, false)
})

test('percentual: vale a regra de moto própria vigente; regra de peças não entra', () => {
  const regras = [regra({ percentual: '1.500' }), regra({ base: 'proprias_pecas', percentual: '5.000' })]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), 1.5)
})

test('percentual: base padrão conta como moto própria só para o papel vendedor', () => {
  const regras = [regra({ base: 'padrao', percentual: '0.800' })]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), 0.8)
  assert.equal(percentualDaComissao(regras, 'aux_adm', '2026-11'), null)
})

test('percentual: regra encerrada, futura ou de premiação não vale; sem regra é null, não zero', () => {
  const regras = [
    regra({ vigenciaFim: '2026-10', percentual: '2.000' }),
    regra({ vigenciaInicio: '2026-12', percentual: '3.000' }),
    regra({ tipo: 'premiacao', percentual: '4.000' }),
  ]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), null)
})

test('percentual: regra com vigência a partir do mês e regra sempre vigente valem no mês', () => {
  assert.equal(percentualDaComissao([regra({ vigenciaInicio: '2026-11', percentual: '1.000' })], 'vendedor', '2026-11'), 1)
  assert.equal(percentualDaComissao([regra({ vigenciaInicio: null, percentual: '1.000' })], 'vendedor', '2026-11'), 1)
})

test('percentual: base desconhecida de vendedor conta como moto própria, como a Folha paga', () => {
  assert.equal(percentualDaComissao([regra({ base: 'base_desconhecida', percentual: '1.500' })], 'vendedor', '2026-11'), 1.5)
})

test('percentual: duas regras de moto própria vigentes no mês somam, como a Folha paga', () => {
  const regras = [regra({ vigenciaInicio: null, percentual: '1.000' }), regra({ vigenciaInicio: '2026-11', percentual: '2.000' })]
  assert.equal(percentualDaComissao(regras, 'vendedor', '2026-11'), 3)
})

test('paridade com a Folha: com duas regras de moto própria, a comissão do painel é a que a Folha calcula', () => {
  const regras = [regra({ percentual: '1.000' }), regra({ base: 'padrao', percentual: '0.500' })]
  const liquido = 183040
  const folha = calcularRegrasFolha(regras, 'vendedor', { propriasMotos: liquido, propriasPecas: 0, propriosServicos: 0, lojaMotos: 0, lojaPecas: 0, lojaServicos: 0 }, '2026-11').comissao
  const painel = calcularComissaoForma2({ liquido, liquidoAnt: 0, cheio: liquido, percentual: percentualDaComissao(regras, 'vendedor', '2026-11'), percentualAnt: null, dentroDoMes: true })
  assert.equal(painel.comissao, centavos(folha))
})

test('forma 2, dentro do mês: comissão é o líquido da comissão vezes o percentual; taxas são cheio menos líquido', () => {
  const r = calcularComissaoForma2({ liquido: 183040, liquidoAnt: 156750, cheio: 201570, percentual: 1, percentualAnt: 1, dentroDoMes: true })
  assert.deepEqual(r, { situacao: 'valor', comissao: 1830.4, comissaoAnt: 1567.5, taxas: 18530 })
})

test('forma 2, dentro do mês sem regra: situação "sem_regra" e comissão nula (nunca zero)', () => {
  const r = calcularComissaoForma2({ liquido: 1000, liquidoAnt: 0, cheio: 1000, percentual: null, percentualAnt: null, dentroDoMes: true })
  assert.equal(r.situacao, 'sem_regra')
  assert.equal(r.comissao, null)
})

test('forma 2, período que não é mês inteiro: situação "por_mes" e comissão nula, mesmo com regra', () => {
  const r = calcularComissaoForma2({ liquido: 1000, liquidoAnt: 0, cheio: 1000, percentual: 1, percentualAnt: 1, dentroDoMes: false })
  assert.equal(r.situacao, 'por_mes')
  assert.equal(r.comissao, null)
})

test('comparação: 1 a 3 de dezembro compara com 1 a 3 de novembro, com a regra de novembro', () => {
  const regras = [regra({ percentual: '1.000', vigenciaFim: '2026-11' }), regra({ percentual: '2.000', vigenciaInicio: '2026-12' })]
  const mesAnt = mesmoPeriodoNoMesAnterior({ dataInicio: '2026-12-01', dataFim: '2026-12-03' })
  assert.deepEqual(mesAnt, { dataInicio: '2026-11-01', dataFim: '2026-11-03', mes: '2026-11' })
  const r = calcularComissaoForma2({
    liquido: 100000, liquidoAnt: 50000, cheio: 100000, dentroDoMes: true,
    percentual: percentualDaComissao(regras, 'vendedor', '2026-12'),
    percentualAnt: percentualDaComissao(regras, 'vendedor', mesAnt.mes),
  })
  assert.equal(r.comissao, 2000)
  assert.equal(r.comissaoAnt, 500)
})

test('comparação: sem regra no mês de comparação, a comissão anterior é nula, nunca zero', () => {
  const r = calcularComissaoForma2({ liquido: 100000, liquidoAnt: 50000, cheio: 100000, percentual: 2, percentualAnt: null, dentroDoMes: true })
  assert.equal(r.comissaoAnt, null)
})

test('comparação: fim que o mês anterior não tem fica no último dia dele (31 de março vira 28 de fevereiro)', () => {
  assert.deepEqual(mesmoPeriodoNoMesAnterior({ dataInicio: '2026-03-01', dataFim: '2026-03-31' }),
    { dataInicio: '2026-02-01', dataFim: '2026-02-28', mes: '2026-02' })
})

test('comparação: virada de ano (1 a 5 de janeiro compara com 1 a 5 de dezembro do ano anterior)', () => {
  assert.deepEqual(mesmoPeriodoNoMesAnterior({ dataInicio: '2027-01-01', dataFim: '2027-01-05' }),
    { dataInicio: '2026-12-01', dataFim: '2026-12-05', mes: '2026-12' })
})

test('comparação: o texto do card diz o mês por extenso, em minúsculas', () => {
  assert.equal(textoMesmoPeriodo('2026-11'), 'mesmo período de novembro')
})
