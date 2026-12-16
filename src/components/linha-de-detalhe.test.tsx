import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LinhaDeDetalhe } from './linha-de-detalhe'

const classesDaLinha = (props: { className?: string }) => {
  const html = renderToStaticMarkup(createElement(LinhaDeDetalhe, { rotulo: 'Cidade', children: 'Pouso Verde', ...props }))
  return new Set(/<div class="([^"]*)"/.exec(html)![1].split(' '))
}

// Quem já usa a linha (gaveta e painel de detalhe) não passa className: ela segue com divisória e respiro.
test('sem className, a linha tem a divisória e o respiro de sempre', () => {
  const classes = classesDaLinha({})
  for (const c of ['border-b', 'border-border', 'py-2']) assert.ok(classes.has(c), c)
})

// O cartão compacto da lista de Lojas (#632) usa a mesma linha sem divisória: o className vence o que conflita e acrescenta o resto.
test('com className, ele troca a divisória e o respiro e acrescenta o que veio', () => {
  const classes = classesDaLinha({ className: 'border-0 py-0 text-[13px]' })
  for (const c of ['border-0', 'py-0', 'text-[13px]']) assert.ok(classes.has(c), c)
  for (const c of ['border-b', 'py-2']) assert.equal(classes.has(c), false, c)
})
