import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisoDoCnpjEmissor, cnpjComRazao, fraseNaoPronto, fraseNotaSemEmpresa } from './frase-emissao'
import { formatarCpfCnpj } from '@/lib/documento'
import { cnpjDeTeste } from '@/test/semear-conta'

const cnpj = cnpjDeTeste()
const numero = formatarCpfCnpj(cnpj)
const comRazao = { cnpj, razaoSocial: 'Exemplo Motos Ltda' }
const semRazao = { cnpj, razaoSocial: null }
const VENDEDOR = 'Peça à administração.'
const ADMIN = 'Veja Admin → Notas fiscais.'

test('uma falta: a frase nomeia o CNPJ com a razão social e o que falta', () => {
  assert.equal(fraseNaoPronto(comRazao, ['sem regra fiscal'], false),
    `A NF desta moto sai pelo CNPJ ${numero} (Exemplo Motos Ltda), que ainda não está pronto para emitir: sem regra fiscal. ${VENDEDOR}`)
})

test('duas faltas: a lista junta as duas com "e"', () => {
  assert.equal(fraseNaoPronto(semRazao, ['sem certificado A1 válido', 'sem empresa na Nota Gateway'], false),
    `A NF desta moto sai pelo CNPJ ${numero}, que ainda não está pronto para emitir: sem certificado A1 válido e sem empresa na Nota Gateway. ${VENDEDOR}`)
})

test('três faltas: a última vem com "e", sem vírgula antes', () => {
  assert.equal(fraseNaoPronto(semRazao, ['sem certificado A1 válido', 'sem empresa na Nota Gateway', 'sem regra fiscal'], false),
    `A NF desta moto sai pelo CNPJ ${numero}, que ainda não está pronto para emitir: sem certificado A1 válido, sem empresa na Nota Gateway e sem regra fiscal. ${VENDEDOR}`)
})

test('razão social vazia ou só com espaço: o CNPJ sai só com o número', () => {
  for (const razaoSocial of ['', '   ']) {
    assert.equal(cnpjComRazao({ cnpj, razaoSocial }), `CNPJ ${numero}`)
  }
})

test('sem razão social cadastrada: o CNPJ sai só com o número', () => {
  assert.equal(cnpjComRazao(semRazao), `CNPJ ${numero}`)
  assert.equal(avisoDoCnpjEmissor(semRazao), `A NF desta moto sai pelo CNPJ ${numero}`)
})

test('quem configura fiscal recebe o caminho da tela de Notas fiscais; quem não configura, o pedido à administração', () => {
  assert.equal(fraseNaoPronto(comRazao, ['sem regra fiscal'], true).endsWith(ADMIN), true)
  assert.equal(fraseNaoPronto(comRazao, ['sem regra fiscal'], false).endsWith(VENDEDOR), true)
})

test('NF gravada sem empresa na Nota Gateway: a frase nomeia o CNPJ com a razão social, sem falar de A1 nem de regra', () => {
  assert.equal(fraseNotaSemEmpresa(comRazao, 'Peça à administração'),
    `Esta NF é do CNPJ ${numero} (Exemplo Motos Ltda), que está sem empresa na Nota Gateway. ${VENDEDOR}`)
})

test('NF gravada sem empresa na Nota Gateway e sem razão social: a frase traz só o número do CNPJ', () => {
  assert.equal(fraseNotaSemEmpresa(semRazao, 'Veja Admin → Notas fiscais'),
    `Esta NF é do CNPJ ${numero}, que está sem empresa na Nota Gateway. ${ADMIN}`)
})
