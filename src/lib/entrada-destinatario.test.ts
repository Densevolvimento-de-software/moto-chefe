import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cnpjGrupoDoDestinatario, ehMotoDeXml, fraseDaMotoForaDoGrupo, fraseDaNotaForaDoGrupo } from './entrada-destinatario'

const DOIS = [{ id: 'cg-1', cnpj: '11111111000191' }, { id: 'cg-2', cnpj: '22222222000191' }]

test('moto de XML é a que traz o campo do destinatário, vazio incluso; sem o campo é planilha', () => {
  assert.equal(ehMotoDeXml({ destinatarioCnpj: '11111111000191' }), true)
  assert.equal(ehMotoDeXml({ destinatarioCnpj: '' }), true)
  assert.equal(ehMotoDeXml({ destinatarioCnpj: undefined }), false)
  assert.equal(ehMotoDeXml({}), false)
})

test('o destinatário que bate com o 2º CNPJ do grupo devolve a linha dele, com ou sem máscara', () => {
  assert.equal(cnpjGrupoDoDestinatario('22.222.222/0001-91', DOIS), 'cg-2')
  assert.equal(cnpjGrupoDoDestinatario('22222222000191', DOIS), 'cg-2')
})

test('destinatário vazio, ausente, CPF ou CNPJ de outro grupo não é do grupo', () => {
  assert.equal(cnpjGrupoDoDestinatario('', DOIS), null)
  assert.equal(cnpjGrupoDoDestinatario(undefined, DOIS), null)
  assert.equal(cnpjGrupoDoDestinatario(null, DOIS), null)
  assert.equal(cnpjGrupoDoDestinatario('12345678901', DOIS), null)
  assert.equal(cnpjGrupoDoDestinatario('1234567890123', DOIS), null)
  assert.equal(cnpjGrupoDoDestinatario('33333333000191', DOIS), null)
})

test('grupo sem CNPJ não tem destinatário do grupo, nem vazio', () => {
  assert.equal(cnpjGrupoDoDestinatario('11111111000191', []), null)
  assert.equal(cnpjGrupoDoDestinatario('', []), null)
})

test('a frase da moto diz o CNPJ, serve a CPF e a nota sem documento, e nunca cita a opção do script', () => {
  const frase = fraseDaMotoForaDoGrupo('CHASSI1', '33333333000191')
  assert.match(frase, /^CHASSI1: nota emitida para o CNPJ 33\.333\.333\/0001-91, que não é de loja deste grupo\./)
  assert.doesNotMatch(frase, /--aceito|aceito-cnpj/)
  assert.doesNotMatch(frase, /[—–]/)
  assert.match(fraseDaMotoForaDoGrupo('CHASSI1', '12345678901'), /para o CPF 123\.456\.789-01,/)
  assert.equal(fraseDaMotoForaDoGrupo('CHASSI1', ''), 'CHASSI1: a nota não traz o CNPJ do destinatário. Só entra moto de nota emitida para o CNPJ de uma loja do grupo.')
  assert.match(fraseDaNotaForaDoGrupo('33333333000191'), /^Nota emitida para o CNPJ 33\.333\.333\/0001-91, que não é de loja deste grupo\./)
  assert.match(fraseDaNotaForaDoGrupo('33333333000191'), /transfira as motos para cá\.$/)
})
