import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import NotFound from './not-found'

const marcado = renderToStaticMarkup(createElement(NotFound))

test('mostra o título "Página não encontrada"', () => {
  assert.match(marcado, /<h1[^>]*>Página não encontrada<\/h1>/)
})

test('o botão "Voltar ao início" é um link para o dashboard', () => {
  assert.match(marcado, /<a [^>]*href="\/dashboard"[^>]*>Voltar ao início<\/a>/)
})

test('a tela traz o marcador data-tela="nao-encontrada" (a matriz e2e acha por ele, não pelo texto do Next)', () => {
  assert.match(marcado, /data-tela="nao-encontrada"/)
})

test('o texto da tela não usa travessão', () => {
  assert.equal(marcado.includes('—'), false)
})

test('a tela não traz cor fixa: só nomes de variável do tema, sem hex nem paleta', () => {
  assert.equal(/#[0-9a-fA-F]{3,8}\b|\b(bg|text|border)-(slate|gray|zinc|red|green|emerald|blue|white|black)/.test(marcado), false)
})
