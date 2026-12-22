import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conferirEdicaoDaNota, lerEdicao } from '@/lib/notagateway/tributacao-editada'
import { lerRascunho } from './rascunho-tributacao'

// Dados fictícios.
const PADRAO = { naturezaOperacao: 'Venda de mercadoria', cfop: '5102', ncm: '87116000', cest: '', origem: '0', cstIcms: '00', aliquotaIcms: '12.00', cstPis: '', aliquotaPis: '', cstCofins: '', aliquotaCofins: '', cstIpi: '', aliquotaIpi: '', ibptFederal: '', ibptEstadual: '', cstIbsCbs: '', classTribIbsCbs: '' }

test('a alíquota que a conferência da tela aceita é a que o servidor aceita ao ler o pedido enviado', () => {
  for (const digitado of ['1,234', '12,345', '99,999', '12,5', '7']) {
    const tela = lerRascunho({ aliquotaIcms: digitado }, PADRAO, { exigeDifal: false })
    assert.deepEqual(tela.erros, {}, `a tela devia aceitar ${digitado}`)
    assert.ok(tela.edicao, `a tela devia enviar ${digitado}`)
    const servidor = lerEdicao(tela.edicao)
    assert.ok(servidor.ok, `o servidor recusou o que a tela aceitou (${digitado}): ${servidor.ok ? '' : servidor.erro}`)
    assert.deepEqual(servidor.edicao, tela.edicao, digitado)
  }
})

// Regra com CST 000 e classificação 000001, a da maioria dos grupos (#851).
const COM_REGRA = { ...PADRAO, cstIbsCbs: '000', classTribIbsCbs: '000001' }
const CTX = { exigeDifal: false }

test('classificação de volta ao padrão, e igual à regra nos dois campos, não leva nada (#851)', () => {
  assert.equal(lerRascunho({ classTribIbsCbs: '000001' }, COM_REGRA, CTX).edicao, undefined)
  assert.equal(lerRascunho({ cstIbsCbs: '000', classTribIbsCbs: '000001' }, COM_REGRA, CTX).edicao, undefined, 'igual ao padrão nos dois: o pedido é o de hoje')
})

test('o pedido que a tela monta para o IBS/CBS passa pelo servidor sem mudar (mesma regra nos dois lados, #851)', () => {
  for (const rascunho of [{ classTribIbsCbs: '200001' }, { classTribIbsCbs: '200001', cstIbsCbs: '000' }, { classTribIbsCbs: '200001', cstIbsCbs: '' }, { cstIbsCbs: '200' }]) {
    const tela = lerRascunho(rascunho, COM_REGRA, CTX)
    assert.ok(tela.edicao, JSON.stringify(rascunho))
    const lida = lerEdicao(tela.edicao)
    assert.ok(lida.ok, JSON.stringify(rascunho))
    const conferida = conferirEdicaoDaNota(COM_REGRA, lida.edicao, CTX)
    assert.ok(conferida.ok, JSON.stringify(rascunho))
    assert.deepEqual(conferida.edicao, tela.edicao, JSON.stringify(rascunho))
  }
})
