import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  cnpjDeEntradaDaMoto, cnpjGrupoDoDestinatario, ehMotoDeXml, FRASE_ESCOLHER_CNPJ_COMPRADOR, FRASE_GRUPO_SEM_CNPJ,
  fraseDaMotoForaDoGrupo, fraseDaNotaForaDoGrupo,
} from './entrada-destinatario'
import { FRASE_CNPJ_NAO_ENCONTRADO } from './grupo-cnpj'

const DOIS = [{ id: 'cg-1', cnpj: '11111111000191' }, { id: 'cg-2', cnpj: '22222222000191' }]
const UNICO = [{ id: 'cg-1', cnpj: '11111111000191' }]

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

// Moto de XML leva o CNPJ do destinatário da nota; planilha e manual levam o comprador do pedido (ou o único CNPJ).
test('moto de XML do 2º CNPJ do grupo grava esse CNPJ, e o comprador enviado não muda nada', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({ destinatarioCnpj: '22.222.222/0001-91' }, DOIS, 'cg-1'), { ok: true, cnpjGrupoId: 'cg-2' })
})

test('moto de XML de CNPJ fora do grupo ou sem destinatário não tem CNPJ de entrada aqui: quem recusa é a regra do destinatário', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({ destinatarioCnpj: '33333333000191' }, DOIS, undefined), { ok: true, cnpjGrupoId: null })
  assert.deepEqual(cnpjDeEntradaDaMoto({ destinatarioCnpj: '' }, DOIS, undefined), { ok: true, cnpjGrupoId: null })
})

test('planilha num grupo de 2 CNPJs sem comprador recusa com a frase de escolher', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({}, DOIS, undefined), { ok: false, frase: FRASE_ESCOLHER_CNPJ_COMPRADOR })
})

test('planilha num grupo de 2 CNPJs grava no comprador escolhido, quando ele é do grupo', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({}, DOIS, 'cg-2'), { ok: true, cnpjGrupoId: 'cg-2' })
})

test('comprador que não é do grupo recebe a frase de CNPJ não encontrado, sem dizer onde existe', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({}, DOIS, 'cg-9'), { ok: false, frase: FRASE_CNPJ_NAO_ENCONTRADO })
})

test('planilha num grupo de 1 CNPJ sem comprador grava o único', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({}, UNICO, undefined), { ok: true, cnpjGrupoId: 'cg-1' })
})

test('planilha num grupo de 1 CNPJ com comprador que não é o único recebe a frase de CNPJ não encontrado', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({}, UNICO, 'cg-2'), { ok: false, frase: FRASE_CNPJ_NAO_ENCONTRADO })
})

test('planilha num grupo sem CNPJ recusa com a frase de grupo sem CNPJ', () => {
  assert.deepEqual(cnpjDeEntradaDaMoto({}, [], undefined), { ok: false, frase: FRASE_GRUPO_SEM_CNPJ })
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
