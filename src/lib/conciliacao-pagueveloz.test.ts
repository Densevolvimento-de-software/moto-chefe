import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tipoDoCupom } from './conciliacao-pagueveloz'

const CUPOM_CREDITO = `      VIA ESTABELECIMENTO | VENDA
           07/07/2026 14:58
MOTOCHEFE SUL DE MINAS
CNPJ:57.113.017/0001-72
PAYWAVE/VISA          R$6.531,12
VISA CREDITO 15x - Aprovado por senha
  AUTO:799092 TERM:A0088080`

// A PagueVeloz não tem campo de crédito/débito: a informação só existe no
// texto do cupom. Sem cupom, a única pista é a quantidade de parcelas.
test('crédito lido do cupom', () => {
  assert.equal(tipoDoCupom(CUPOM_CREDITO, 15), 'credito')
})

test('débito lido do cupom, mesmo com 1 parcela', () => {
  assert.equal(tipoDoCupom('MASTERCARD DEBITO - Aprovado por senha', 1), 'debito')
})

test('sem cupom, mais de uma parcela é crédito', () => {
  assert.equal(tipoDoCupom(null, 12), 'credito')
})

test('sem cupom e parcela única é débito', () => {
  assert.equal(tipoDoCupom('', 1), 'debito')
})
