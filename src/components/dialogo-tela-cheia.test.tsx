// DialogoTelaCheia: `lateral` marca a forma de painel (#842). Quem desenha painel, modal e tela cheia é o CSS por largura da tela,
// que o JSDOM não calcula; o que o teste prova é a marca que a Etapa 6 e o CSS leem.

import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

async function montar(extra: Record<string, unknown> = {}) {
  const { createElement } = await import('react')
  const { DialogoTelaCheia } = await import('./dialogo-tela-cheia')
  const Exemplo = (p: Record<string, unknown>) => createElement(DialogoTelaCheia, { aberto: true, onFechar: () => {}, titulo: 'Titulo', ...p } as never, 'conteudo')
  montados.push((await montarDialogo(Exemplo as never, extra as never)).desmontar)
  return document.querySelector('[data-slot="dialog-content"]')
}

test('sem `lateral` o diálogo é o de sempre, sem marca de forma', async () => {
  const popup = await montar()
  assert.ok(popup)
  assert.equal(popup.getAttribute('data-forma'), null)
})

test('com `lateral` o diálogo se marca como painel', async () => {
  const popup = await montar({ lateral: true })
  assert.equal(popup?.getAttribute('data-forma'), 'painel')
})

// O véu é o comum dos diálogos (`bg-black/10`); só o painel o escurece, como no protótipo da P5.
const veu = () => document.querySelector('[data-slot="dialog-overlay"]')

test('com `lateral` o véu escurece mais que o comum', async () => {
  await montar({ lateral: true })
  assert.ok(veu()?.classList.contains('bg-black/45'))
  assert.equal(veu()?.classList.contains('bg-black/10'), false)
})

test('sem `lateral` o véu segue o comum dos outros diálogos', async () => {
  await montar()
  assert.ok(veu()?.classList.contains('bg-black/10'))
  assert.equal(veu()?.classList.contains('bg-black/45'), false)
})
