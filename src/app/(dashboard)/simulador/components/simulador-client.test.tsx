// Simulador no padrão das taxas (#91): no card do PIX, o rodapé "Só para a loja" com o custo do PIX e o que
// entra na conta; sem custo no grupo, nada. Não muda preço, desconto nem o orçamento impresso do cliente.
// Com custos diferentes entre as contas do PIX (#634, PR9), a pergunta "PIX em qual conta?" mora nesse rodapé, sem nada escolhido.
// Frete (action) e janela de impressão são a fronteira de fora.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, escolher } from '@/test/eventos-dom'
import type { PixDoSimulador } from '@/lib/custo-pix'
import { capturarImpressao } from '@/test/impressao-em-tela'

const { dom, desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const acoesMock = mock.module('../actions', { namedExports: { simularFreteAction: async () => ({ ok: false, erro: 'sem frete' }) } })
after(() => acoesMock.restore())
const impressao = capturarImpressao(dom)

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
})

const texto = (el: Element | null = document.body) => (el?.textContent ?? '').replace(/\s+/g, ' ')
const botao = (t: string) => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === t)
const RODAPE = 'Só para a loja, fora do orçamento do cliente'
const TAXAS = { taxasCartao: { '12': 0.08, '21': 0.12 }, taxasDebito: {}, taxasLink: {}, taxasFinanciamento: {} }

async function montar(custoPix: PixDoSimulador) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ResultadoTaxas } = await import('./simulador-client')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  // Trocar de modelo é mudar a prop no mesmo componente, como o casco faz.
  const mostrar = (valorMinimo: string) => act(async () => {
    const modelo = { id: 'm1', nome: 'Scooter 3000', valorMinimo, imagemUrl: null }
    root.render(createElement(ResultadoTaxas, { modelo, taxas: { ...TAXAS, custoPix }, lojasFrete: [], isAdmin: false, lojaUsuarioId: null }))
  })
  await mostrar('10000.00')
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return { act, mostrar }
}

// Os três cards de preço, sem o rodapé da loja: o que o cliente vê.
const precosDoCliente = () => {
  const grade = document.querySelector('[data-precos-destaque]')
  const copia = grade?.cloneNode(true) as Element | undefined
  copia?.querySelector('[aria-label="Só para a loja"]')?.remove()
  return texto(copia ?? null)
}

// As linhas de texto do rodapé: a de cima e, quando há, o custo e o que entra (as duas partes de cada uma).
const linhasDoRodape = () => [...(document.querySelector('[aria-label="Só para a loja"]')?.querySelectorAll('p') ?? [])].map(p => {
  const partes = p.querySelectorAll('span')
  return partes.length ? [...partes].map(s => texto(s)).join(' ') : texto(p)
})

test('grupo com 0,20%: o card do PIX mostra o rodapé só para a loja, com custo e o que entra', async () => {
  await montar({ taxa: 0.002 })
  assert.deepEqual(linhasDoRodape(), [RODAPE, 'Custo do PIX R$ 20,00', 'Entra na conta no PIX R$ 9.980,00'])
})

test('grupo sem custo do PIX: sem rodapé', async () => {
  await montar({ taxa: 0 })
  assert.equal(texto().includes(RODAPE), false)
})

test('o custo do PIX não muda os preços do cliente: 21x, 12x, valor promocional, desconto e economia', async () => {
  await montar({ taxa: 0 })
  const semCusto = precosDoCliente()
  for (const d of montados.splice(0)) await d()
  await montar({ taxa: 0.002 })
  assert.ok(semCusto.includes('Valor Promocional'), semCusto)
  assert.equal(precosDoCliente(), semCusto)
})

test('o orçamento impresso não leva o rodapé nem o custo do PIX', async () => {
  await montar({ taxa: 0.002 })
  await clicar(botao('Imprimir / Salvar PDF'))
  assert.deepEqual(impressao.janelas, ['aberta'])
  const html = await impressao.papel()
  assert.match(html, /Scooter 3000/)
  assert.doesNotMatch(html, /Só para a loja|Custo do PIX|Entra na conta/)
})

// ─── Custos diferentes entre as contas do PIX (#634, PR9): "PIX em qual conta?", dentro do rodapé só para a loja ──────────────────

const PERGUNTA = 'PIX em qual conta?'
const CONTA_A = 'final 1111 · custo 0,20% · Banco A'
const CONTA_B = 'final 2222 · custo 0,00% · Banco B'
const DUAS = { contas: [{ rotulo: CONTA_A, taxa: 0.002 }, { rotulo: CONTA_B, taxa: 0 }] }
const campo = () => document.querySelector('select') as HTMLSelectElement
const rodape = () => document.querySelector('[aria-label="Só para a loja"]')

test('custos diferentes: a pergunta vem sem nada escolhido, dentro do rodapé só para a loja, com as contas na ordem e sem custo', async () => {
  await montar(DUAS)
  assert.deepEqual([...campo().labels].map(l => texto(l)), [PERGUNTA])
  assert.ok(rodape()?.contains(campo()), 'a pergunta mora no rodapé só para a loja')
  assert.equal(campo().value, '')
  assert.deepEqual([...campo().options].map(o => texto(o)), ['Escolha a conta...', CONTA_A, CONTA_B])
  assert.deepEqual(linhasDoRodape(), [RODAPE])
  assert.doesNotMatch(texto(), /Custo do PIX|Entra na conta/)
})

test('custos diferentes: o campo e as opções levam o texto inteiro no title, porque o campo fechado corta o fim', async () => {
  await montar(DUAS)
  assert.deepEqual([...campo().options].slice(1).map(o => o.title), [CONTA_A, CONTA_B])
  await escolher(campo(), '0')
  assert.equal(campo().title, CONTA_A)
})

test('escolher a conta de 0,20%: o rodapé mostra o custo dela e o que entra, e a pergunta fica no lugar', async () => {
  await montar(DUAS)
  await escolher(campo(), '0')
  assert.equal(campo().value, '0')
  assert.deepEqual(linhasDoRodape(), [RODAPE, 'Custo do PIX R$ 20,00', 'Entra na conta no PIX R$ 9.980,00'])
})

test('escolher a conta de custo 0: sem linhas de custo, como o grupo sem custo; voltar a "Escolha a conta..." também', async () => {
  await montar(DUAS)
  await escolher(campo(), '1')
  assert.equal(campo().value, '1')
  assert.deepEqual(linhasDoRodape(), [RODAPE])
  await escolher(campo(), '0')
  await escolher(campo(), '')
  assert.deepEqual(linhasDoRodape(), [RODAPE])
})

test('trocar de modelo mantém a conta escolhida e o custo recalcula no valor do novo modelo', async () => {
  const { mostrar } = await montar(DUAS)
  await escolher(campo(), '0')
  await mostrar('20000.00')
  assert.equal(campo().value, '0')
  assert.deepEqual(linhasDoRodape(), [RODAPE, 'Custo do PIX R$ 40,00', 'Entra na conta no PIX R$ 19.960,00'])
})

test('um custo só (mesmo o das contas): sem pergunta, o rodapé de sempre', async () => {
  await montar({ taxa: 0.002 })
  assert.equal(document.querySelector('select'), null)
  assert.doesNotMatch(texto(), new RegExp(PERGUNTA.replace('?', '\\?')))
})

test('com custos diferentes, escolhida a conta ou não, os preços do cliente são os de um grupo sem custo', async () => {
  await montar({ taxa: 0 })
  const semCusto = precosDoCliente()
  for (const d of montados.splice(0)) await d()
  await montar(DUAS)
  assert.equal(precosDoCliente(), semCusto)
  await escolher(campo(), '0')
  assert.equal(precosDoCliente(), semCusto)
})

test('com custos diferentes, a pergunta some no Ctrl+P com o rodapé, e o orçamento impresso não leva nada das contas', async () => {
  await montar(DUAS)
  await escolher(campo(), '0')
  assert.match(rodape()?.getAttribute('class') ?? '', /print:hidden/)
  await clicar(botao('Imprimir / Salvar PDF'))
  assert.deepEqual(impressao.janelas, ['aberta'])
  const html = await impressao.papel()
  assert.match(html, /Scooter 3000/)
  assert.doesNotMatch(html, /Só para a loja|Custo do PIX|Entra na conta|PIX em qual conta|Banco A|Banco B|final 1111|custo 0,20%/)
})
