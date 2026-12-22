import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lerEdicao } from '@/lib/notagateway/tributacao-editada'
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
