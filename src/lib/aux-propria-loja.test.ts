import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { auxRespeitaALoja } from './aux-propria-loja'

describe('auxRespeitaALoja', () => {
  test('aux_adm age só na própria loja: venda de outra loja do grupo fica de fora', () => {
    assert.equal(auxRespeitaALoja({ papel: 'aux_adm', lojaId: 'loja-propria' }, 'loja-propria'), true)
    assert.equal(auxRespeitaALoja({ papel: 'aux_adm', lojaId: 'loja-propria' }, 'loja-irma'), false)
  })
  test('aux_adm sem loja própria não age em loja nenhuma', () => {
    assert.equal(auxRespeitaALoja({ papel: 'aux_adm', lojaId: null }, 'loja-irma'), false)
  })
  test('sócio e admin não são limitados por esta regra (o servidor aplica a dele)', () => {
    assert.equal(auxRespeitaALoja({ papel: 'admin_socio', lojaId: null }, 'loja-irma'), true)
  })
})
