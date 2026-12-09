// Aba Importações (#654): trocar loja ou período não deixa o resultado anterior sob os filtros novos.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar } = montarDom()
after(desmontar)

type Resposta = { importacoes: { nf: string; data: string; quemRegistrou: string; entradas: number; movidas: number }[] } | { error: string }
type Consulta = { lojaId: string; de: string; ate: string; resolver: (r: Resposta) => void }

// Cada consulta fica pendente até o teste responder: o teste vê a tela entre a troca de filtro e a resposta.
const consultas: Consulta[] = []
const listarImportacoesEntrada = (parametros: { lojaId: string; de: string; ate: string }) =>
  new Promise<Resposta>(resolver => { consultas.push({ ...parametros, resolver }) })
// O detalhe fica pendente: o teste só prova que a consulta saiu com a NF clicada.
const motosConsultas: { lojaId: string; nf: string }[] = []
const listarMotosDaImportacaoEntrada = (parametros: { lojaId: string; nf: string }) => {
  motosConsultas.push(parametros)
  return new Promise<never>(() => {})
}
const acoesMock = mock.module('../importacoes-actions', { namedExports: { listarImportacoesEntrada, listarMotosDaImportacaoEntrada } })
after(() => acoesMock.restore())

const raizes: { unmount(): void }[] = []
afterEach(async () => {
  const { act } = await import('react')
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
  consultas.length = 0
  motosConsultas.length = 0
})

const LOJAS = [{ id: 'loja-a', nome: 'Loja Centro' }, { id: 'loja-b', nome: 'Loja Norte' }]
const PERIODO = { de: '2026-12-01', ate: '2026-12-07' }

async function montar() {
  const React = (await import('react')).default
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ImportacoesTab } = await import('./importacoes-tab')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const raiz = createRoot(container)
  raizes.push(raiz)
  await act(async () => {
    raiz.render(React.createElement(ImportacoesTab, { lojas: LOJAS, lojaInicial: 'loja-a', periodoInicial: PERIODO }))
  })
}

async function responderUltima(resposta: Resposta) {
  const { act } = await import('react')
  const consulta = consultas.at(-1)
  assert.ok(consulta, 'a tela não chamou a consulta')
  await act(async () => {
    consulta.resolver(resposta)
    await new Promise(r => setTimeout(r, 0))
  })
}

async function escolherLoja(id: string) {
  const { act } = await import('react')
  const select = document.querySelector('select') as HTMLSelectElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')!.set!.call(select, id)
    select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
}

async function mudarDe(data: string) {
  const { act } = await import('react')
  const de = document.querySelectorAll('input[type=date]')[0] as HTMLInputElement
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(de, data)
    de.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

async function clicar(elemento: Element) {
  const { act } = await import('react')
  await act(async () => { elemento.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) })
}

const texto = () => document.body.textContent ?? ''
const botaoImprimir = () => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Imprimir')
const NF_A = { nf: 'NF-A', data: '2026-12-05T13:00:00.000Z', quemRegistrou: 'Ana', entradas: 1, movidas: 0 }
const NF_B = { nf: 'NF-B', data: '2026-12-06T13:00:00.000Z', quemRegistrou: 'Caio', entradas: 2, movidas: 0 }

test('trocar de loja tira o resultado da loja anterior, desabilita Imprimir e mostra o carregamento até a resposta da nova', async () => {
  await montar()
  await responderUltima({ importacoes: [NF_A] })
  assert.ok(texto().includes('NF-A'))
  assert.equal(botaoImprimir()?.disabled, false)

  await escolherLoja('loja-b')
  assert.ok(!texto().includes('NF-A'), 'a tabela da loja A ficou sob a loja B')
  assert.ok(texto().includes('Carregando'))
  assert.equal(botaoImprimir()?.disabled, true, 'Imprimir habilitado com a consulta da loja B pendente')

  await responderUltima({ importacoes: [NF_B] })
  assert.ok(texto().includes('NF-B'))
  assert.ok(!texto().includes('NF-A'))
  assert.equal(botaoImprimir()?.disabled, false)
})

test('trocar o período tira o resultado anterior, desabilita Imprimir até a resposta do novo período', async () => {
  await montar()
  await responderUltima({ importacoes: [NF_A] })
  assert.equal(botaoImprimir()?.disabled, false)

  await mudarDe('2026-12-03')
  assert.ok(!texto().includes('NF-A'), 'a tabela do período anterior ficou sob o período novo')
  assert.equal(consultas.at(-1)?.de, '2026-12-03')
  assert.ok(texto().includes('Carregando'))
  assert.equal(botaoImprimir()?.disabled, true, 'Imprimir habilitado com o período novo pendente')
})

test('loja vazia e volta à mesma loja não reapresentam o resultado antigo', async () => {
  await montar()
  await responderUltima({ importacoes: [NF_A] })

  await escolherLoja('')
  assert.ok(!texto().includes('NF-A'))

  await escolherLoja('loja-a')
  assert.ok(!texto().includes('NF-A'), 'a volta à loja mostrou o resultado de antes')
  assert.ok(texto().includes('Carregando'))

  await responderUltima({ importacoes: [NF_A, NF_B] })
  assert.ok(texto().includes('NF-B'))
})

// A NF é um botão nativo: Enter e Espaço disparam o clique no navegador, que este teste não exercita.
// O teste prova o botão e o clique que ele dispara: o detalhe abre com a NF clicada.
test('a NF da linha é um botão, e o clique nele abre o detalhe daquela NF', async () => {
  await montar()
  await responderUltima({ importacoes: [NF_A] })

  const botao = document.querySelector('tbody button')
  assert.ok(botao, 'a NF não é um botão: sem ele o teclado não abre o detalhe')
  assert.equal(botao.textContent, 'NF-A')
  assert.equal(botao.getAttribute('aria-expanded'), 'false')

  await clicar(botao)
  assert.equal(botao.getAttribute('aria-expanded'), 'true')
  assert.deepEqual(motosConsultas, [{ lojaId: 'loja-a', nf: 'NF-A' }])
})
