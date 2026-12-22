import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { RegraSaida } from './payload'
import { origemDeSaida, tributacaoDaNota, tributacaoPorDestino, tributosAproximados } from './tributacao'

const REGRA: RegraSaida = {
  naturezaOperacao: 'Venda de mercadoria',
  cfopInterno: '5405', cstIcmsInterno: '60',
  cfopInterestadual: '6404', cstIcmsInterestadual: '00', aliquotaIcmsInterestadual: '12.00',
  cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000',
  cstIpi: '99', cstIbsCbs: '000', classTribIbsCbs: '000001', crt: 3,
  origemFixa: null, ibptFederal: '13.45', ibptEstadual: '18.00',
}

const venda = (ufDoComprador: string) => ({
  ufEmitente: 'MG',
  cliente: { endereco: { uf: ufDoComprador } },
  moto: { ncm: '87116000', cest: '2600100', origem: '1' },
})

test('venda dentro do estado: CFOP e CST internos, sem alíquota de ICMS; origem 1 sai 2', () => {
  assert.deepEqual(tributacaoDaNota(venda('MG'), REGRA), {
    naturezaOperacao: 'Venda de mercadoria',
    cfop: '5405', ncm: '87116000', cest: '2600100', origem: '2',
    cstIcms: '60', aliquotaIcms: null,
    cstPis: '01', aliquotaPis: '0.6500', cstCofins: '01', aliquotaCofins: '3.0000',
    cstIpi: '99', aliquotaIpi: '0',
    cstIbsCbs: '000', classTribIbsCbs: '000001',
    ibptFederal: '13.45', ibptEstadual: '18.00',
  })
})

test('venda para outro estado: CFOP, CST e alíquota de ICMS da interestadual; a UF vale em minúsculas', () => {
  const t = tributacaoDaNota(venda('sp'), REGRA)
  assert.deepEqual([t.cfop, t.cstIcms, t.aliquotaIcms], ['6404', '00', '12.00'])
})

test('origem fixa da regra vence a da ficha, inclusive a fixa "0"', () => {
  assert.equal(tributacaoDaNota(venda('MG'), { ...REGRA, origemFixa: '0' }).origem, '0')
  assert.equal(tributacaoDaNota(venda('MG'), { ...REGRA, origemFixa: null }).origem, '2')
})

test('IBPT ausente na regra vira nulo, não indefinido', () => {
  const t = tributacaoDaNota(venda('MG'), { ...REGRA, ibptFederal: undefined, ibptEstadual: undefined })
  assert.deepEqual([t.ibptFederal, t.ibptEstadual], [null, null])
})

test('origem de saída segue o contador: 0→0, 1→2, 4→4 (e 2 continua 2)', () => {
  assert.equal(origemDeSaida('0'), '0')
  assert.equal(origemDeSaida('1'), '2')
  assert.equal(origemDeSaida('2'), '2')
  assert.equal(origemDeSaida('4'), '4')
  assert.equal(origemDeSaida(null), '0')
})

// Cenário 7: o total aproximado (IBPT) sai de um lugar só, que a nota e a tela leem.
test('tributosAproximados: percentuais e valores em reais sobre o valor da venda, ao centavo', () => {
  // Valores conferidos na NF 3003 de homologação: 4104,84 + 1558,80 = 5663,64.
  assert.deepEqual(tributosAproximados(12990, 31.6, 12), {
    percentualFederal: 31.6, valorFederal: 4104.84,
    percentualEstadual: 12, valorEstadual: 1558.8,
    percentualMunicipal: 0, valorMunicipal: 0,
    valorTotal: 5663.64,
  })
  assert.equal(tributosAproximados(10000, 20, 10)?.valorTotal, 3000)
})

test('tributosAproximados: só um dos percentuais vale o outro 0; nenhum dos dois, sem total', () => {
  const soFederal = tributosAproximados(10000, 20, undefined)
  assert.deepEqual([soFederal?.valorFederal, soFederal?.percentualEstadual, soFederal?.valorEstadual, soFederal?.valorTotal], [2000, 0, 0, 2000])
  assert.equal(tributosAproximados(10000, undefined, 10)?.valorTotal, 1000)
  assert.equal(tributosAproximados(10000, 0, 0)?.valorTotal, 0, 'zero é um percentual: o total sai 0')
  assert.equal(tributosAproximados(10000, undefined, undefined), undefined)
})

test('com o destino que a UF da venda dá, a tributação por destino é a tributação da nota (#847)', () => {
  assert.deepEqual(tributacaoPorDestino(venda('MG'), REGRA, false), tributacaoDaNota(venda('MG'), REGRA))
  assert.deepEqual(tributacaoPorDestino(venda('SP'), REGRA, true), tributacaoDaNota(venda('SP'), REGRA))
})

test('trocar só o destino muda CFOP, CST e alíquota do ICMS, e mais nada (#847)', () => {
  const interno = tributacaoPorDestino(venda('SP'), REGRA, false)
  const interestadual = tributacaoPorDestino(venda('SP'), REGRA, true)
  const diferem = Object.keys(interno).filter(c => interno[c as keyof typeof interno] !== interestadual[c as keyof typeof interno])
  assert.deepEqual(diferem, ['cfop', 'cstIcms', 'aliquotaIcms'])
  assert.deepEqual([interno.cfop, interno.cstIcms, interno.aliquotaIcms], ['5405', '60', null])
  assert.deepEqual([interestadual.cfop, interestadual.cstIcms, interestadual.aliquotaIcms], ['6404', '00', '12.00'])
})
