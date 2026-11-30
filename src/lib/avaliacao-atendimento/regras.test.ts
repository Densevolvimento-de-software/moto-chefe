import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MINIMO_PARA_VENDEDOR, PERGUNTAS_AVALIACAO, mediaDasNotas, primeiroNome, validarResposta } from './regras'

const dez = (n: unknown) => Array.from({ length: 10 }, () => n)

test('são as 10 perguntas aprovadas, na ordem', () => {
  assert.equal(PERGUNTAS_AVALIACAO.length, 10)
  assert.equal(PERGUNTAS_AVALIACAO[0], 'Fui bem recebido e tratado com atenção')
  assert.equal(PERGUNTAS_AVALIACAO[4], 'Na entrega técnica, explicou como funciona a moto e os cuidados que ela precisa')
  assert.equal(PERGUNTAS_AVALIACAO[9], 'Eu indicaria esta loja para um amigo')
})

test('resposta com 10 notas válidas e sem comentário', () => {
  assert.deepEqual(validarResposta({ notas: dez(5) }), { ok: true, notas: dez(5), comentario: null })
})

test('recusa nota fora de 1 a 5, quebrada, em texto ou faltando', () => {
  for (const notas of [dez(5).slice(0, 9), [0, ...dez(5).slice(1)], [6, ...dez(5).slice(1)], [4.5, ...dez(5).slice(1)], ['5', ...dez(5).slice(1)], null, 'x'])
    assert.equal(validarResposta({ notas }).ok, false, JSON.stringify(notas))
  assert.equal(validarResposta(null).ok, false)
})

test('comentário só com espaços vira null, e com mais de 1.000 caracteres é recusado', () => {
  assert.deepEqual(validarResposta({ notas: dez(3), comentario: '   ' }), { ok: true, notas: dez(3), comentario: null })
  assert.deepEqual(validarResposta({ notas: dez(3), comentario: ' bom ' }), { ok: true, notas: dez(3), comentario: 'bom' })
  assert.equal(validarResposta({ notas: dez(3), comentario: 'a'.repeat(1000) }).ok, true)
  assert.equal(validarResposta({ notas: dez(3), comentario: 'a'.repeat(1001) }).ok, false)
  assert.equal(validarResposta({ notas: dez(3), comentario: 42 }).ok, false)
})

test('campo a mais no pedido não passa para o resultado', () => {
  const r = validarResposta({ notas: dez(4), grupoId: 'x', vendaId: 'y' })
  assert.deepEqual(Object.keys(r).sort(), ['comentario', 'notas', 'ok'])
})

test('média simples das notas e primeiro nome', () => {
  assert.equal(mediaDasNotas([5, 4, 5, 4, 5, 4, 5, 4, 5, 4]), 4.5)
  assert.equal(primeiroNome('  João  da Silva'), 'João')
  assert.equal(MINIMO_PARA_VENDEDOR, 3)
})
