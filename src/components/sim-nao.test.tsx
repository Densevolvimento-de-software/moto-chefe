// Controle Sim/Não das perguntas por conta: um grupo de rádio (o leitor de tela diz "Sim, selecionado"), sem nada escolhido
// enquanto a conta não foi respondida.
import { createElement } from 'react'
import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

async function montar(props: { valor: boolean | null; disabled?: boolean }) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { SimNao } = await import('./sim-nao')
  const escolhas: boolean[] = []
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(SimNao, { rotulo: 'Entra no PIX?', onChange: v => escolhas.push(v), ...props })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  const radios = () => [...container.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  return { escolhas, radios, grupo: () => container.querySelector('[role="radiogroup"]') }
}

test('é um grupo de rádio com o rótulo da pergunta e duas opções, Sim e Não', async () => {
  const { grupo, radios } = await montar({ valor: null })
  assert.equal(grupo()?.getAttribute('aria-label'), 'Entra no PIX?')
  assert.deepEqual(radios().map(r => r.textContent), ['Sim', 'Não'])
})

test('a opção escolhida fica marcada, e sem resposta nenhuma fica marcada', async () => {
  for (const [valor, marcados] of [[true, ['true', 'false']], [false, ['false', 'true']], [null, ['false', 'false']]] as const) {
    const { radios } = await montar({ valor })
    assert.deepEqual(radios().map(r => r.getAttribute('aria-checked')), marcados, `valor ${valor}`)
  }
})

test('clicar em Sim ou Não avisa a escolha; clicar de novo na escolhida repete o aviso, sem desmarcar', async () => {
  const { escolhas, radios } = await montar({ valor: true })
  await clicar(radios()[1])
  await clicar(radios()[0])
  assert.deepEqual(escolhas, [false, true])
})

test('travado: as duas opções ficam desabilitadas e o clique não avisa nada', async () => {
  const { escolhas, radios } = await montar({ valor: null, disabled: true })
  assert.deepEqual(radios().map(r => r.disabled), [true, true])
  await clicar(radios()[0])
  assert.deepEqual(escolhas, [])
})
