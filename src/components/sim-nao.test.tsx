// Controle Sim/Não das perguntas por conta: dois botões num grupo rotulado, cada um com `aria-pressed` (o leitor de tela diz "Sim, pressionado"),
// sem nada pressionado enquanto a conta não foi respondida.
import { createElement } from 'react'
import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

async function montar(props: { valor: boolean | null; disabled?: boolean; semSim?: string }) {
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
  const radios = () => [...container.querySelectorAll<HTMLButtonElement>('[role="group"] button')]
  return { escolhas, radios, grupo: () => container.querySelector('[role="group"]') }
}

test('é um grupo com o rótulo da pergunta e duas opções, Sim e Não', async () => {
  const { grupo, radios } = await montar({ valor: null })
  assert.equal(grupo()?.getAttribute('aria-label'), 'Entra no PIX?')
  assert.deepEqual(radios().map(r => r.textContent), ['Sim', 'Não'])
})

test('a opção escolhida fica pressionada, e sem resposta nenhuma fica pressionada', async () => {
  for (const [valor, marcados] of [[true, ['true', 'false']], [false, ['false', 'true']], [null, ['false', 'false']]] as const) {
    const { radios } = await montar({ valor })
    assert.deepEqual(radios().map(r => r.getAttribute('aria-pressed')), marcados, `valor ${valor}`)
  }
})

test('as duas opções são botões nativos, alcançados pelo Tab um a um (nenhum fora da ordem de foco)', async () => {
  const { radios } = await montar({ valor: true })
  for (const r of radios()) {
    assert.equal(r.tagName, 'BUTTON')
    assert.equal(r.type, 'button')
    assert.ok(r.tabIndex >= 0, `${r.textContent} fora da ordem de foco`)
    r.focus()
    assert.equal(document.activeElement, r, `${r.textContent} não recebe foco`)
  }
})

test('não promete o teclado do grupo de rádio: sem role de rádio (setas não trocam a opção)', async () => {
  const { radios, grupo } = await montar({ valor: true })
  assert.notEqual(grupo()?.getAttribute('role'), 'radiogroup')
  assert.deepEqual(radios().map(r => r.getAttribute('role')), [null, null])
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

test('semSim: o "Sim" fica desabilitado, com o motivo no title, e só o "Não" avisa a escolha; sem ele os dois valem', async () => {
  const { radios, escolhas } = await montar({ valor: true, semSim: 'Só dá para responder Não.' })
  const [sim, nao] = radios()
  assert.deepEqual([sim.disabled, nao.disabled, sim.title, nao.title], [true, false, 'Só dá para responder Não.', ''])
  assert.equal(sim.getAttribute('aria-pressed'), 'true', 'o "Sim" guardado segue marcado até o "Não" ser escolhido')
  await clicar(sim)
  await clicar(nao)
  assert.deepEqual(escolhas, [false])
  const livre = await montar({ valor: true })
  assert.deepEqual(livre.radios().map(r => r.disabled), [false, false])
})
