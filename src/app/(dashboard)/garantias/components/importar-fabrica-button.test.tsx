// Aviso da importação das garantias da fábrica (#631, D5): moto que está no CD fica sem garantia, e o aviso diz quais chassis
// transferir para uma loja; sem moto no CD, o aviso é o de sempre. A action é a fronteira de fora.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import { botao } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Loja = { loja: string; importadas: number; semChassi: number; noCd: string[]; erro?: string }
let resultado: { porLoja: Loja[]; semCredencial: string[] } = { porLoja: [], semCredencial: [] }
const avisos: { tipo: string; texto: string }[] = []
mock.module('../actions', { namedExports: { importarGarantiasFabricaAction: async () => resultado } })
mock.module('sonner', { namedExports: { toast: Object.fromEntries(['info', 'success', 'warning', 'error'].map(tipo =>
  [tipo, (texto: string) => { avisos.push({ tipo, texto }) }])) } })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  resultado = { porLoja: [], semCredencial: [] }
  avisos.length = 0
})

async function importar(porLoja: Loja[], semCredencial: string[] = []) {
  resultado = { porLoja, semCredencial }
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ImportarFabricaButton } = await import('./importar-fabrica-button')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(ImportarFabricaButton)) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  await clicar(botao('Importar da Fábrica'))
}

const loja = (nome: string, importadas: number, noCd: string[] = [], erro?: string): Loja => ({ loja: nome, importadas, semChassi: 0, noCd, erro })

test('sem moto no CD, o aviso é o de sempre: o total, o detalhe por loja e as lojas sem login', async () => {
  await importar([loja('Loja A', 2), loja('Loja B', 0)], ['Loja C'])
  assert.deepEqual(avisos, [{ tipo: 'success', texto: '2 garantias importadas\nLoja A: 2\nSem login cadastrado: Loja C' }])
})

test('sem nada importado e sem moto no CD, diz que não há garantia nova na fábrica', async () => {
  await importar([loja('Loja A', 0)])
  assert.deepEqual(avisos, [{ tipo: 'info', texto: 'Nenhuma garantia nova na fábrica' }])
})

test('com garantia importada e moto no CD, o aviso ganha a linha com os chassis separados por vírgula', async () => {
  await importar([loja('Loja A', 1, ['CHASSI1', 'CHASSI2']), loja('Loja B', 0, ['CHASSI3'])])
  assert.deepEqual(avisos, [{ tipo: 'success', texto: '1 garantia importada\nLoja A: 1\nMoto no CD, transfira para uma loja: CHASSI1, CHASSI2, CHASSI3' }])
})

test('com nada importado e só moto no CD, não diz que não há garantia nova e manda transferir a moto', async () => {
  await importar([loja('Loja A', 0, ['CHASSI1'])])
  assert.deepEqual(avisos, [{ tipo: 'warning', texto: '0 garantias importadas\nMoto no CD, transfira para uma loja: CHASSI1' }])
})

test('com falha numa loja e moto no CD, o aviso leva a linha das motos e a loja que falhou', async () => {
  await importar([loja('Loja A', 0, ['CHASSI1'], 'Portal fora do ar')])
  assert.deepEqual(avisos, [{ tipo: 'warning', texto: '0 garantias importadas\nMoto no CD, transfira para uma loja: CHASSI1\nFalhou em: Loja A' }])
})
