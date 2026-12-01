// Interruptor das telas de lojas e da chave: o "Salvando" fica numa região de status que já existe antes da gravação,
// para o leitor de tela anunciar a mudança do texto.
import { createElement } from 'react'
import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

const PROPS = { checado: false, rotuloAcessivel: 'Loja MotoChefe: Centro', rotulos: { ligado: 'Marcada', desligado: 'Desmarcada' }, onMudar: () => {} }

async function montar(salvando: boolean, salvo = false) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { Interruptor } = await import('./interruptor')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const desenhar = async (s: boolean, sv = salvo) => { await act(async () => { root.render(createElement(Interruptor, { ...PROPS, salvando: s, salvo: sv })) }) }
  await desenhar(salvando)
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return { desenhar }
}

test('"Salvando" fica dentro de uma região de status, e a mesma região já existe antes da gravação', async () => {
  const { desenhar } = await montar(false)
  const regiao = document.querySelector('[role="status"]')
  assert.ok(regiao, 'a região existe com o interruptor parado')
  assert.equal(regiao.textContent, 'Desmarcada')
  await desenhar(true)
  assert.equal(document.querySelector('[role="status"]'), regiao, 'a região é a mesma depois de começar a gravar')
  assert.ok(regiao.textContent?.includes('Salvando'), 'o Salvando entra nessa região')
})

// O "relative" da área de toque vale só abaixo de md: sem o prefixo, muda a posição no desktop.
test('a área de toque é só do celular: o relative da constante tem prefixo max-md', async () => {
  const { AREA_DE_TOQUE_NO_CELULAR } = await import('@/components/area-de-toque')
  const classes = AREA_DE_TOQUE_NO_CELULAR.split(' ')
  assert.ok(classes.includes('max-md:relative'), 'relative só abaixo de md')
  assert.equal(classes.includes('relative'), false, 'relative sem prefixo muda o desktop')
})

test('"Salvo" aparece na mesma região de status, no lugar do rótulo, e "Salvando" vale mais que "Salvo"', async () => {
  const { desenhar } = await montar(false)
  const regiao = document.querySelector('[role="status"]')!
  await desenhar(false, true)
  assert.equal(document.querySelector('[role="status"]'), regiao, 'é a mesma região')
  assert.equal(regiao.textContent, 'Salvo')
  await desenhar(true, true)
  assert.ok(regiao.textContent?.includes('Salvando') && !regiao.textContent.includes('Salvo '), 'Salvando vence')
  await desenhar(false, false)
  assert.equal(regiao.textContent, 'Desmarcada')
})

test('travado: não aceita mudança, mas não mostra "Salvando"', async () => {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { Interruptor } = await import('./interruptor')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const mudancas: boolean[] = []
  await act(async () => { root.render(createElement(Interruptor, { ...PROPS, salvando: false, travado: true, onMudar: v => mudancas.push(v) })) })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const chave = document.querySelector('button[role="switch"]')!
  assert.equal(chave.getAttribute('aria-disabled'), 'true')
  assert.equal(document.querySelector('[role="status"]')?.textContent, 'Desmarcada')
  await act(async () => { chave.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  assert.deepEqual(mudancas, [], 'o clique no interruptor travado não muda nada')
})
