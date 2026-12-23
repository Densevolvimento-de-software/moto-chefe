import { test } from 'node:test'
import assert from 'node:assert/strict'
import { centavosParaCima, fechaNoCentavo } from './centavos'

test('centavosParaCima: qualquer fração de centavo sobe', () => {
  assert.equal(centavosParaCima(783.661), 783.67)
  assert.equal(centavosParaCima(915.7508), 915.76)
})

test('centavosParaCima: valor exato não sobe pelo resto de ponto flutuante', () => {
  assert.equal(centavosParaCima(800.0000000001), 800)
  assert.equal(centavosParaCima(0.1 + 0.2), 0.3)
  assert.equal(centavosParaCima(9600 / 12), 800)
})

test('fechaNoCentavo: até dois decimais passa, mesmo com o ruído do ponto flutuante', () => {
  for (const v of [0, 399, 329.9, 1.1, 0.07, 1880.5, 0.1 + 0.2]) assert.equal(fechaNoCentavo(v), true, String(v))
})

test('fechaNoCentavo: fração de centavo não passa', () => {
  for (const v of [1.999, 0.004, 799.001, 0.005]) assert.equal(fechaNoCentavo(v), false, String(v))
})
