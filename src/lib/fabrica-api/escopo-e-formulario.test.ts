import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.CERT_MASTER_KEY ??= 'c'.repeat(64)

import { lerCampoChave, lojasDoEscopoDoUsuario, MENSAGEM_CHAVE_INVALIDA, podeAtualizarFabricaApi } from './escopo-e-formulario'

const CHAVE = 'mcb_live_' + 'a1'.repeat(20)

test('campo vazio ou só espaços mantém a chave', () => {
  assert.deepEqual(lerCampoChave('', false), { acao: 'manter' })
  assert.deepEqual(lerCampoChave('   ', false), { acao: 'manter' })
  assert.deepEqual(lerCampoChave(null, false), { acao: 'manter' })
})

test('chave válida com espaços e quebra de linha é aparada', () => {
  assert.deepEqual(lerCampoChave(`  ${CHAVE}\n`, false), { acao: 'gravar', chave: CHAVE })
})

test('chave inválida lança a mensagem combinada', () => {
  assert.throws(() => lerCampoChave('mcb_test_' + 'a'.repeat(40), false), { message: MENSAGEM_CHAVE_INVALIDA })
  assert.equal(MENSAGEM_CHAVE_INVALIDA, 'Chave da API inválida: começa com mcb_live_ e tem 40 letras e números depois')
})

test('remover vence qualquer texto no campo, até um inválido', () => {
  assert.deepEqual(lerCampoChave(CHAVE, true), { acao: 'remover' })
  assert.deepEqual(lerCampoChave('lixo', true), { acao: 'remover' })
})

test('papéis que podem atualizar: admin geral, sócio e quem opera a loja', () => {
  for (const p of ['admin_geral', 'admin_socio', 'aux_adm']) assert.equal(podeAtualizarFabricaApi(p), true)
  for (const p of ['vendedor', 'mecanico', 'admin_rede']) assert.equal(podeAtualizarFabricaApi(p), false)
})

const LOJAS = [{ id: 'l1' }, { id: 'l2' }, { id: 'l3' }]

test('admin e sócio atualizam o grupo todo; aux_adm só a própria loja', () => {
  assert.deepEqual(lojasDoEscopoDoUsuario({ papel: 'admin_geral', lojaId: null }, LOJAS), ['l1', 'l2', 'l3'])
  assert.deepEqual(lojasDoEscopoDoUsuario({ papel: 'admin_socio', lojaId: 'l1' }, LOJAS), ['l1', 'l2', 'l3'])
  assert.deepEqual(lojasDoEscopoDoUsuario({ papel: 'aux_adm', lojaId: 'l2' }, LOJAS), ['l2'])
})

test('aux_adm sem loja, ou com loja fora do grupo, não atualiza nada', () => {
  assert.deepEqual(lojasDoEscopoDoUsuario({ papel: 'aux_adm', lojaId: null }, LOJAS), [])
  assert.deepEqual(lojasDoEscopoDoUsuario({ papel: 'aux_adm', lojaId: 'outra' }, LOJAS), [])
})
