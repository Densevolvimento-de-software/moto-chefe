import { test, before, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createElement, act } from 'react'
import type { Root } from 'react-dom/client'
import type { CartaResumo } from '../../vendas/cartas-correcao-actions'
import type { NotaResumo } from '../../vendas/nfe-propria-actions'
import { montarDom } from '@/test/montar-dom'

const { desmontar } = montarDom()
after(desmontar)
let root: Root | undefined
afterEach(async () => {
  if (root) await act(async () => root!.unmount())
  root = undefined
  falhaDaLista = null
  semResposta = false
  document.body.replaceChildren()
})

const carta = (id: string, numero: number, situacao: CartaResumo['situacao']): CartaResumo => ({
  id, numero, correcao: `Correção ${numero}`, situacao, motivoStatus: null, protocolo: '135260000000001',
  ambiente: 'Homologacao', por: 'Usuário de teste', criadoEm: '2026-11-30T19:09:00Z',
})
let cartas: CartaResumo[] = []
// Quando põe texto aqui, a lista de cartas responde com esta frase de erro (a action recusou).
let falhaDaLista: string | null = null
// Liga o caso em que a chamada nem chega ao servidor: o fetch do navegador rejeita com TypeError.
let semResposta = false

const nota = { id: 'nota-1', ambiente: 'Homologacao', status: 'Autorizada' } as NotaResumo
const naoDeveChamar = async () => { throw new Error('Este cenário só lê a lista de cartas.') }
const modulos: { restore(): void }[] = []
before(() => {
  modulos.push(mock.module('../../vendas/cartas-correcao-actions', { namedExports: {
    cartasDaNotaAction: async () => {
      if (semResposta) throw new TypeError('Failed to fetch')
      return falhaDaLista ? { ok: false, error: falhaDaLista } : { ok: true, cartas }
    },
    descartarCartaAction: naoDeveChamar, emitirCartaCorrecaoAction: naoDeveChamar, reconsultarCartasAction: naoDeveChamar,
  } }))
})
after(() => modulos.forEach(m => m.restore()))

async function abrir(formAberto = false) {
  const { createRoot } = await import('react-dom/client')
  const { NfSaidaCartas } = await import('./nf-saida-cartas')
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root!.render(createElement(NfSaidaCartas, { nota, formAberto, onFecharForm: () => {} })))
  return container
}
const hrefs = (c: HTMLElement) => [...c.querySelectorAll('a')].map(a => `${a.textContent?.trim()} -> ${a.getAttribute('href')}`)

test('carta autorizada mostra "XML da carta" e "PDF da carta", cada um com a rota da própria carta', async () => {
  cartas = [carta('c-ok', 1, 'autorizada')]
  const c = await abrir()
  assert.deepEqual(hrefs(c), ['XML da carta -> /api/nf-saida/cartas/c-ok/xml', 'PDF da carta -> /api/nf-saida/cartas/c-ok/pdf'])
})

test('carta pendente ou recusada não tem link de XML nem de PDF', async () => {
  cartas = [carta('c-pend', 1, 'pendente'), carta('c-rec', 2, 'recusada')]
  const c = await abrir()
  assert.deepEqual(hrefs(c), [])
})

test('com várias cartas, só as autorizadas ganham o PDF, cada uma com o seu id', async () => {
  cartas = [carta('c-1', 1, 'autorizada'), carta('c-2', 2, 'recusada'), carta('c-3', 3, 'autorizada')]
  const pdfs = hrefs(await abrir()).filter(h => h.startsWith('PDF da carta'))
  assert.deepEqual(pdfs.sort(), ['PDF da carta -> /api/nf-saida/cartas/c-1/pdf', 'PDF da carta -> /api/nf-saida/cartas/c-3/pdf'])
})

test('a lista que falha mostra "Não deu para carregar as cartas." seguido da frase da action, sem parêntese', async () => {
  falhaDaLista = 'Nota não encontrada'
  const c = await abrir(true)
  const textos = [...c.querySelectorAll('p')].map(p => p.textContent)
  assert.ok(textos.includes('Não deu para carregar as cartas. Nota não encontrada'), `textos na tela: ${JSON.stringify(textos)}`)
})

test('a lista sem resposta do servidor mostra a frase genérica, sem o recado do navegador', async () => {
  semResposta = true
  const c = await abrir(true)
  const textos = [...c.querySelectorAll('p')].map(p => p.textContent)
  assert.ok(textos.includes('Não deu para carregar as cartas. Não foi possível concluir. Tente de novo.'), `textos na tela: ${JSON.stringify(textos)}`)
  assert.ok(!textos.some(t => t?.includes('Failed to fetch')), `textos na tela: ${JSON.stringify(textos)}`)
})
