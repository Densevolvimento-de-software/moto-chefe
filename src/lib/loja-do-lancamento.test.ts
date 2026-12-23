import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FRASE_TELA_DE_OUTRA_LOJA, lojaEfetivaDoLancamento } from './loja-do-lancamento'

test('sócio e admin escolhem a loja; sem escolha, o motivo é sem_loja', () => {
  for (const papel of ['admin_socio', 'admin_geral']) {
    assert.deepEqual(lojaEfetivaDoLancamento({ papel, lojaId: 'l1' }, 'l2'), { lojaId: 'l2' })
    for (const pedida of ['', null, undefined]) {
      assert.deepEqual(lojaEfetivaDoLancamento({ papel, lojaId: 'l1' }, pedida), { recusa: 'sem_loja' })
    }
  }
})

test('os demais lançam na própria loja, com ela no pedido ou sem loja nenhuma', () => {
  for (const papel of ['aux_adm', 'vendedor', 'mecanico']) {
    for (const pedida of ['l1', '', null, undefined]) {
      assert.deepEqual(lojaEfetivaDoLancamento({ papel, lojaId: 'l1' }, pedida), { lojaId: 'l1' })
    }
  }
})

test('os demais com outra loja no pedido: outra_loja; sem loja no cadastro: sem_loja', () => {
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'aux_adm', lojaId: 'l1' }, 'l2'), { recusa: 'outra_loja' })
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'aux_adm', lojaId: null }, 'l2'), { recusa: 'sem_loja' })
})

test('a frase da tela antiga é a aprovada (#1080)', () => {
  assert.equal(FRASE_TELA_DE_OUTRA_LOJA, 'Esta tela foi aberta em outra loja, e nada foi salvo. Recarregue a página para lançar na loja atual.')
})
