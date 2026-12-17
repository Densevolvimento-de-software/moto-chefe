import { test } from 'node:test'
import assert from 'node:assert/strict'
import { converterCamposNumericos, type CampoNumericoRegra } from './regra-fiscal-numeros'

// Vazio em todos, exceto o campo do teste.
function pedido(valores: Partial<Record<CampoNumericoRegra, string>> = {}): Record<CampoNumericoRegra, string> {
  return { aliquotaIcmsInterestadual: '', aliquotaPis: '', aliquotaCofins: '', ibptFederal: '', ibptEstadual: '', ...valores }
}

const FRASE_FEDERAL = 'Tributos aprox. federal (%): use um número, ex.: 5,93'

test('vírgula decimal é gravada com ponto nos 5 campos, na precisão da coluna', () => {
  const r = converterCamposNumericos(pedido({ aliquotaIcmsInterestadual: '5,93', aliquotaPis: '5,93', aliquotaCofins: '5,93', ibptFederal: '5,93', ibptEstadual: '5,93' }))
  assert.deepEqual(r, { ok: true, valores: {
    aliquotaIcmsInterestadual: '5.93', aliquotaPis: '5.9300', aliquotaCofins: '5.9300', ibptFederal: '5.93', ibptEstadual: '5.93',
  } })
})

test('ponto decimal continua gravando igual', () => {
  const r = converterCamposNumericos(pedido({ aliquotaIcmsInterestadual: '12.00', aliquotaPis: '0.6500', ibptFederal: '31.60' }))
  assert.equal(r.ok && r.valores.aliquotaIcmsInterestadual, '12.00')
  assert.equal(r.ok && r.valores.aliquotaPis, '0.6500')
  assert.equal(r.ok && r.valores.ibptFederal, '31.60')
})

test('ponto com três casas é decimal, não milhar: 1.650 em PIS grava 1.6500', () => {
  for (const texto of ['1.650', '1,650']) {
    const r = converterCamposNumericos(pedido({ aliquotaPis: texto }))
    assert.equal(r.ok && r.valores.aliquotaPis, '1.6500', `entrada ${texto}`)
  }
  for (const texto of ['7.6', '7,60', '7.600']) {
    const r = converterCamposNumericos(pedido({ aliquotaCofins: texto }))
    assert.equal(r.ok && r.valores.aliquotaCofins, '7.6000', `entrada ${texto}`)
  }
})

test('zeros à direita além das casas não contam como casa a mais', () => {
  const r = converterCamposNumericos(pedido({ aliquotaIcmsInterestadual: '5,930' }))
  assert.equal(r.ok && r.valores.aliquotaIcmsInterestadual, '5.93')
})

test('espaços ao redor são ignorados', () => {
  const r = converterCamposNumericos(pedido({ ibptFederal: ' 5,93 ' }))
  assert.equal(r.ok && r.valores.ibptFederal, '5.93')
})

test('vazio grava null nos 5 campos, sem erro', () => {
  assert.deepEqual(converterCamposNumericos(pedido()), {
    ok: true, valores: { aliquotaIcmsInterestadual: null, aliquotaPis: null, aliquotaCofins: null, ibptFederal: null, ibptEstadual: null },
  })
})

test('texto que não é número volta erro com o nome do campo e exemplo, sem lançar exceção', () => {
  for (const ruim of ['abc', '5,9,3', '5%', '5,', '-5', '1 2', '1.2.3', 'R$ 5']) {
    assert.deepEqual(converterCamposNumericos(pedido({ ibptFederal: ruim })), { ok: false, erro: FRASE_FEDERAL }, `entrada ${ruim}`)
  }
})

test('número com mais casas que a coluna volta erro de precisão e não arredonda', () => {
  assert.deepEqual(converterCamposNumericos(pedido({ ibptFederal: '5,933' })), {
    ok: false, erro: 'Tributos aprox. federal (%): use até 2 casas decimais e menos de 1000, ex.: 5,93',
  })
  assert.deepEqual(converterCamposNumericos(pedido({ aliquotaPis: '0,65001' })), {
    ok: false, erro: 'Alíquota PIS (%): use até 4 casas decimais e menos de 100, ex.: 0,65',
  })
})

test('número acima do que a coluna cabe volta erro de precisão', () => {
  assert.deepEqual(converterCamposNumericos(pedido({ ibptFederal: '1000' })), {
    ok: false, erro: 'Tributos aprox. federal (%): use até 2 casas decimais e menos de 1000, ex.: 5,93',
  })
  assert.deepEqual(converterCamposNumericos(pedido({ aliquotaCofins: '100' })), {
    ok: false, erro: 'Alíquota COFINS (%): use até 4 casas decimais e menos de 100, ex.: 3,00',
  })
  assert.equal(converterCamposNumericos(pedido({ ibptFederal: '999,99' })).ok, true)
})
