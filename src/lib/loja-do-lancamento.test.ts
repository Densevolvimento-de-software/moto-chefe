import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lojaEfetivaDoLancamento } from './loja-do-lancamento'

test('loja do lançamento: sócio escolhe; aux_adm só a própria', () => {
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'admin_socio', lojaId: null }, 'l2'), { lojaId: 'l2' })
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'admin_socio', lojaId: null }, null), { erro: 'Loja inválida' })
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'aux_adm', lojaId: 'l1' }, undefined), { lojaId: 'l1' })
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'aux_adm', lojaId: 'l1' }, 'l1'), { lojaId: 'l1' })
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'aux_adm', lojaId: 'l1' }, 'l2'), { erro: 'Sem permissão para esta loja' })
  assert.deepEqual(lojaEfetivaDoLancamento({ papel: 'aux_adm', lojaId: null }, 'l2'), { erro: 'Loja inválida' })
})
