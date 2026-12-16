// Botão de ação da lista de grupos (#632, PR5c): só o ícone na tabela, ícone e texto no cartão do celular. Renderiza de verdade; só o clique é de mentira.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { BotaoDaLista } from './botao-da-lista'

const icone = createElement('svg', { 'data-icone': 'x' })
const html = (comTexto?: boolean) => renderToStaticMarkup(createElement(BotaoDaLista, { icone, rotulo: 'Editar', titulo: 'Editar grupo', comTexto, onClick: () => {} }))

test('na tabela, o botão é só o ícone, com o title; sem texto visível', () => {
  for (const comTexto of [undefined, false]) {
    const markup = html(comTexto)
    assert.match(markup, /<button[^>]*title="Editar grupo"/)
    assert.match(markup, /data-icone="x"/)
    assert.equal(markup.replace(/<[^>]*>/g, ''), '')
  }
})

test('no cartão do celular, o botão leva o ícone e o texto', () => {
  const markup = html(true)
  assert.match(markup, /data-icone="x"/)
  assert.equal(markup.replace(/<[^>]*>/g, ''), 'Editar')
  assert.doesNotMatch(markup, /title=/)
})
