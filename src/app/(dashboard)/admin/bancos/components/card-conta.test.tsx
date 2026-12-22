import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ContaBancaria, ContaDeOutroTitular } from '@/lib/mcpai'
import { CardConta } from './card-conta'

const propria: ContaBancaria = {
  id: 'c-1', banco: 'Banco de teste', tipo: 'corrente', numero: '123-4', saldo: { valor: '10.00', tempoReal: true, atualizadoEm: null },
}

// Texto que a pessoa lê: sem tags e sem os comentários que o React põe entre dois trechos de texto.
const texto = (c: ContaBancaria | ContaDeOutroTitular) =>
  renderToStaticMarkup(createElement(CardConta, { c })).replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('conta de outro CNPJ com titular: mostra o CNPJ formatado e não a frase de titular ausente', () => {
  const t = texto({ ...propria, titularDocumento: '11222333000181' })
  assert.match(t, /CNPJ 11\.222\.333\/0001-81/)
  assert.ok(!t.includes('Titular não informado'))
})

test('conta própria, sem o campo titularDocumento: o card não fala de CNPJ nem de titular', () => {
  const t = texto(propria)
  assert.ok(!t.includes('CNPJ'))
  assert.ok(!t.includes('Titular'))
  assert.ok(t.includes('Banco de teste') && t.includes('Conta Corrente — 123-4'))
})

test('conta de outro CNPJ sem titular (titularDocumento null): diz que o banco não informou e não deixa "CNPJ" solto', () => {
  const t = texto({ ...propria, titularDocumento: null })
  assert.ok(t.includes('Titular não informado pelo banco'))
  assert.ok(!t.includes('CNPJ'))
})

test('conta de titular CPF (sócio): mostra o CPF com as pontas escondidas e não diz "CNPJ"', () => {
  const t = texto({ ...propria, titularDocumento: '52998224725' })
  assert.ok(t.includes('CPF •••.982.247-••'))
  assert.ok(!t.includes('529.982.247-25') && !t.includes('CNPJ'))
})
