import { test } from 'node:test'
import assert from 'node:assert/strict'
import { montarMinhaAvaliacao } from './do-vendedor-montar'

const r = (v: number, comentario: string | null = null) => ({ notas: Array(10).fill(v), comentario })

test('com menos de 3 avaliações não mostra número nem comentário', () => {
  assert.deepEqual(montarMinhaAvaliacao([r(5, 'a'), r(1, 'b')]), { ligada: true, avaliacoes: 2, suficiente: false })
  assert.deepEqual(montarMinhaAvaliacao([]), { ligada: true, avaliacoes: 0, suficiente: false })
})

test('com 3 ou mais: média, média por item e só o texto dos comentários', () => {
  const m = montarMinhaAvaliacao([r(5, 'bom'), r(4), r(3, ' ótimo ')], { embaralhar: <T>(xs: T[]) => xs })
  assert.ok(m.ligada && m.suficiente)
  assert.deepEqual(Object.keys(m).sort(), ['avaliacoes', 'comentarios', 'ligada', 'media', 'porItem', 'suficiente'])
  assert.equal(m.media, 4)
  assert.deepEqual(m.porItem, Array(10).fill(4))
  assert.deepEqual(m.comentarios, ['bom', ' ótimo '])
})

test('comentários saem embaralhados', () => {
  const m = montarMinhaAvaliacao([r(5, '1'), r(4, '2'), r(3, '3')], { embaralhar: <T>(xs: T[]) => [...xs].reverse() })
  assert.ok(m.ligada && m.suficiente)
  assert.deepEqual(m.comentarios, ['3', '2', '1'])
})
