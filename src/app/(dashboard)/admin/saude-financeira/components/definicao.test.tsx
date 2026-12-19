import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { montarDom } from '@/test/montar-dom'

const { desmontar } = montarDom()
after(desmontar)
// O base-ui lê o `document` ao ser importado: o componente entra depois do DOM montado.
let Definicao: typeof import('./definicao')['Definicao']
before(async () => { ({ Definicao } = await import('./definicao')) })

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

async function montar() {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(Definicao, { nome: 'Número de teste', children: 'Explica o número de teste.' })) })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  return container.querySelector('button')!
}
const textoNaPagina = () => document.body.textContent ?? ''

/** O popover monta o conteúdo no portal um quadro depois do clique: espera a condição, sem tempo fixo. */
async function esperar(condicao: () => boolean) {
  for (let i = 0; i < 50 && !condicao(); i++) await act(async () => { await new Promise(ok => setTimeout(ok, 10)) })
  assert.ok(condicao(), 'a condição não veio a tempo')
}

test('o "?" tem nome acessível e a definição só aparece depois de abrir', async () => {
  const botao = await montar()
  assert.equal(botao.getAttribute('aria-label'), 'Definição de Número de teste')
  assert.equal(botao.getAttribute('aria-expanded'), 'false')
  assert.doesNotMatch(textoNaPagina(), /Explica o número de teste/)
})

test('o clique abre a definição, e Esc a fecha', async () => {
  const botao = await montar()
  await act(async () => { botao.click() })
  assert.equal(botao.getAttribute('aria-expanded'), 'true')
  await esperar(() => /Explica o número de teste\./.test(textoNaPagina()))
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
  assert.equal(botao.getAttribute('aria-expanded'), 'false')
  assert.doesNotMatch(textoNaPagina(), /Explica o número de teste/)
})
