import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lojaInicialDoFormulario } from './loja-inicial'

const LISTA = [{ id: 'a' }, { id: 'b' }]

test('quem escolhe a loja e tem no cadastro uma loja da lista abre nela', () => {
  assert.equal(lojaInicialDoFormulario('b', LISTA, true), 'b')
})

test('quem escolhe a loja e tem no cadastro uma loja que a lista não oferece (o CD) abre sem loja', () => {
  assert.equal(lojaInicialDoFormulario('cd', LISTA, true), null)
})

test('quem escolhe a loja e não tem loja no cadastro abre sem loja', () => {
  assert.equal(lojaInicialDoFormulario(null, LISTA, true), null)
})

test('quem é preso à loja fica com a dele, esteja ou não na lista', () => {
  assert.equal(lojaInicialDoFormulario('a', LISTA, false), 'a')
  assert.equal(lojaInicialDoFormulario('cd', LISTA, false), 'cd')
  assert.equal(lojaInicialDoFormulario(null, LISTA, false), null)
})
