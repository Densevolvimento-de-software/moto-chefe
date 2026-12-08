import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cnpjTem14Digitos, somenteDigitos, unicoOuNada } from './grupo-cnpj'

// O agente manda o CNPJ com a máscara escrita no script; o cadastro do grupo
// pode ter sido digitado de outro jeito. Comparar por dígitos faz os dois se
// encontrarem em qualquer das duas grafias.
test('máscaras diferentes do mesmo CNPJ viram a mesma chave', () => {
  assert.equal(somenteDigitos('57.113.017/0001-72'), '57113017000172')
  assert.equal(somenteDigitos('57113017000172'), '57113017000172')
  assert.equal(somenteDigitos(' 63.009.605 / 0001-63 '), '63009605000163')
})

test('CNPJs diferentes continuam diferentes', () => {
  assert.notEqual(somenteDigitos('57.113.017/0001-72'), somenteDigitos('63.009.605/0001-63'))
})

// Cadastro com 13 ou 15 números, ou só texto, não vira CNPJ do grupo.
test('CNPJ de cadastro tem 14 números, com ou sem pontuação', () => {
  assert.equal(cnpjTem14Digitos('11.111.111/0001-11'), true)
  assert.equal(cnpjTem14Digitos(' 11111111000111 '), true)
  assert.equal(cnpjTem14Digitos('1111111100011'), false)
  assert.equal(cnpjTem14Digitos('111111110001111'), false)
  assert.equal(cnpjTem14Digitos(''), false)
  assert.equal(cnpjTem14Digitos('CNPJ principal'), false)
})

// Desempate da busca na Conta, função pura (o caso com banco fica em grupo-cnpjs-leitura.db.test.ts): zero ou dois candidatos não escolhem ninguém.
test('só um candidato é escolhido; zero ou dois devolvem nada', () => {
  assert.equal(unicoOuNada(['a']), 'a')
  assert.equal(unicoOuNada([]), null)
  assert.equal(unicoOuNada(['a', 'b']), null)
})
