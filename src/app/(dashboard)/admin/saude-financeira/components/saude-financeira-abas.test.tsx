// A casca de abas da Saúde financeira (#976): cada aba chega pronta da página, a troca não vai ao servidor e a aba fica na URL.
import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'
import type { AbaId } from '@/lib/saude-financeira/abas'
import type { Partida } from '@/lib/saude-financeira/projecao'

const { desmontar } = montarDom()
after(desmontar)
type Casca = typeof import('./saude-financeira-abas')
let SaudeFinanceiraAbas: Casca['SaudeFinanceiraAbas']
let SimuladorAba: typeof import('./simulador-aba')['SimuladorAba']
before(async () => {
  ({ SaudeFinanceiraAbas } = await import('./saude-financeira-abas'));
  ({ SimuladorAba } = await import('./simulador-aba'))
})

// Números sintéticos: 12 unidades, 3 isentas e 7 lojas pagantes depois de regularizar.
const PARTIDA: Partida = { competencia: '2026-12', unidades: 12, isentas: 3, cds: 0, comCobranca: 5, pagantesPotenciais: 7, mrrNominal: 1995, mrrPotencial: 2793 }

const raizes: { unmount(): void }[] = []
afterEach(async () => {
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
  window.history.replaceState(null, '', '/admin/saude-financeira')
})

async function montar(abaInicial: AbaId) {
  // Depois do `montarDom`: o react-dom decide no import se há DOM.
  const { createRoot } = await import('react-dom/client')
  const el = document.createElement('div')
  document.body.appendChild(el)
  const raiz = createRoot(el)
  raizes.push(raiz)
  const conteudos = {
    'visao-geral': createElement('p', null, 'conteudo da visão geral'),
    comercial: createElement('input', { 'aria-label': 'Buscar', defaultValue: '' }),
    simulador: createElement(SimuladorAba, { partida: PARTIDA }),
  }
  await act(async () => { raiz.render(createElement(SaudeFinanceiraAbas, { abaInicial, conteudos })) })
}
const aba = (nome: string) => [...document.querySelectorAll('[role=tab]')].find(t => t.textContent?.trim() === nome)
const painel = (nome: string) => document.getElementById(aba(nome)?.getAttribute('aria-controls') ?? '')

test('abre na aba que a página mandou; as outras ficam montadas e escondidas', async () => {
  await montar('comercial')
  assert.equal(aba('Comercial')?.getAttribute('aria-selected'), 'true')
  assert.equal(aba('Visão geral')?.getAttribute('aria-selected'), 'false')
  assert.equal(painel('Comercial')?.hidden, false)
  assert.equal(painel('Visão geral')?.hidden, true)
  assert.match(painel('Visão geral')?.textContent ?? '', /conteudo da visão geral/)
})

test('trocar de aba mostra o painel dela e grava a aba na URL sem perder o resto da busca', async () => {
  window.history.replaceState(null, '', '/admin/saude-financeira?periodo=2026-11')
  await montar('visao-geral')
  await clicar(aba('Comercial'))
  assert.equal(painel('Comercial')?.hidden, false)
  assert.equal(painel('Visão geral')?.hidden, true)
  assert.equal(window.location.search, '?periodo=2026-11&aba=comercial')
  await clicar(aba('Visão geral'))
  assert.equal(window.location.search, '?periodo=2026-11&aba=visao-geral')
})

test('a troca não desmonta a aba: o que foi digitado numa aba continua lá quando se volta', async () => {
  await montar('comercial')
  await digitar(document.querySelector<HTMLInputElement>('input[aria-label=Buscar]')!, 'alamo')
  await clicar(aba('Visão geral'))
  await clicar(aba('Comercial'))
  assert.equal(document.querySelector<HTMLInputElement>('input[aria-label=Buscar]')?.value, 'alamo')
})

test('a aba Simulador: o link com ?aba=simulador abre nela; clicar mostra o simulador e grava a aba na URL', async () => {
  await montar('simulador')
  assert.equal(aba('Simulador')?.getAttribute('aria-selected'), 'true')
  assert.equal(painel('Simulador')?.hidden, false)
  assert.match(painel('Simulador')?.textContent ?? '', /Resultado simulado/)
  assert.equal(painel('Comercial')?.hidden, true)

  await clicar(aba('Visão geral'))
  assert.equal(painel('Simulador')?.hidden, true)
  await clicar(aba('Simulador'))
  assert.equal(painel('Simulador')?.hidden, false)
  assert.equal(window.location.search, '?aba=simulador')
})

test('o que foi digitado no Simulador continua lá quando se volta a ele', async () => {
  await montar('simulador')
  const horizonte = () => document.getElementById('simulador-horizonte') as HTMLInputElement
  await digitar(horizonte(), '24')
  await clicar(aba('Comercial'))
  await clicar(aba('Simulador'))
  assert.equal(horizonte().value, '24')
  assert.match(painel('Simulador')?.textContent ?? '', /24 meses/)
})
