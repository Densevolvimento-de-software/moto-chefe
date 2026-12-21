// A busca por loja das Pendências comerciais (#976): é a única parte client do painel; o resto é conferido no teste do painel.
import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createElement } from 'react'
import { montarDom } from '@/test/montar-dom'
import { digitar } from '@/test/eventos-dom'
import { textoVisivel } from '@/test/texto-visivel'
import type { Pendencia } from '@/lib/saude-financeira/resumo'

const { desmontar } = montarDom()
after(desmontar)
type Tela = typeof import('./pendencias')
let Pendencias: Tela['Pendencias']
before(async () => { ({ Pendencias } = await import('./pendencias')) })

const raizes: { unmount(): void }[] = []
afterEach(async () => {
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
})

const linhas: Pendencia[] = [
  { lojaId: 'a', nome: 'Álamo Sul', adesao: 650, mensalidade: 310, motivo: 'aguardando_cobranca' },
  { lojaId: 'b', nome: 'Êxito Centro', adesao: 0, mensalidade: 200.2, motivo: 'contrato_nao_assinado' },
  { lojaId: 'c', nome: 'Zênite', adesao: 120, mensalidade: null, motivo: 'adesao_aberta' },
]
const totais = { recorrente: 510.2, adesoes: 770, potencial: 1280.2 }

async function montar() {
  // Depois do `montarDom`: o react-dom decide no import se há DOM.
  const { createRoot } = await import('react-dom/client')
  const el = document.createElement('div')
  document.body.appendChild(el)
  const raiz = createRoot(el)
  raizes.push(raiz)
  await act(async () => { raiz.render(createElement(Pendencias, { linhas, totais })) })
}
const busca = () => document.querySelector<HTMLInputElement>('input[aria-label="Buscar loja"]')!
const nomesNaTabela = () => [...document.querySelectorAll('tbody th, tbody td:first-child')].map(c => c.textContent?.trim())

test('a busca filtra as lojas por nome, sem acento nem maiúscula; os totais seguem os de todas as pendências', async () => {
  await montar()
  assert.deepEqual(nomesNaTabela(), ['Álamo Sul', 'Êxito Centro', 'Zênite'])
  await digitar(busca(), 'ALAMO s')
  assert.deepEqual(nomesNaTabela(), ['Álamo Sul'])
  await digitar(busca(), 'exito')
  assert.deepEqual(nomesNaTabela(), ['Êxito Centro'])
  assert.match(textoVisivel(document.body.innerHTML), /Recorrente adicional R\$ 510,20\/mês Taxas de adesão R\$ 770,00 Potencial inicial R\$ 1\.280,20/)
})

test('sem loja que case, a tela diz o que foi buscado; apagar a busca traz tudo de volta', async () => {
  await montar()
  await digitar(busca(), 'xyz')
  assert.deepEqual(nomesNaTabela(), [])
  assert.match(textoVisivel(document.body.innerHTML), /Nenhuma loja encontrada para “xyz”\./)
  await digitar(busca(), '')
  assert.equal(nomesNaTabela().length, 3)
  assert.doesNotMatch(textoVisivel(document.body.innerHTML), /Nenhuma loja encontrada/)
})
