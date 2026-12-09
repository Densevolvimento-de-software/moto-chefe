// Botão Imprimir da aba Importações (#656). O jsdom não imprime: o teste prova o que a tela manda para a impressão
// (window.print chamado, a área impressa, a marcação print:hidden e a regra de @media print), não o papel.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import type { Importacao } from '@/lib/entrada-importacoes-regras'

const { dom, desmontar } = montarDom()
after(desmontar)

let impressoes = 0
const aberturas: unknown[] = []
dom.window.print = () => { impressoes++ }
dom.window.open = (() => { aberturas.push('janela'); return null }) as typeof dom.window.open

const LOJA = '2f1c3a6e-0000-4000-8000-000000000001'
const importacoesDoPeriodo: Importacao[] = [
  { nf: '9902', data: '2026-12-08T13:05:00.000Z', quemRegistrou: 'Ana', entradas: 2, movidas: 1 },
  { nf: '9901', data: '2026-12-05T13:00:00.000Z', quemRegistrou: 'Bruno', entradas: 1, movidas: 0 },
]
let respostaDaAcao: { importacoes: Importacao[] } | { error: string } = { importacoes: importacoesDoPeriodo }
const acoes = mock.module('../importacoes-actions', { namedExports: {
  listarImportacoesEntrada: async () => respostaDaAcao,
} })
after(() => acoes.restore())

const raizes: { unmount(): void }[] = []
afterEach(async () => {
  const { act } = await import('react')
  await act(async () => { for (const r of raizes.splice(0)) r.unmount() })
  document.body.innerHTML = ''
  impressoes = 0
  aberturas.length = 0
  respostaDaAcao = { importacoes: importacoesDoPeriodo }
})

async function montar() {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ImportacoesTab } = await import('./importacoes-tab')
  const el = document.createElement('div')
  document.body.appendChild(el)
  const raiz = createRoot(el)
  raizes.push(raiz)
  await act(async () => {
    raiz.render(createElement(ImportacoesTab, {
      lojas: [{ id: LOJA, nome: 'Loja Centro' }],
      lojaInicial: LOJA,
      periodoInicial: { de: '2026-12-03', ate: '2026-12-09' },
    }))
  })
  // Espera a ação (mockada) resolver e a tela desenhar a tabela.
  await act(async () => { await new Promise(r => setTimeout(r, 0)) })
  return el
}

const botaoImprimir = () => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Imprimir')
const areaImpressa = () => document.getElementById('importacoes-impressao')
// Sobe pelos ancestrais: o campo está escondido na impressão se algum deles tem a classe print:hidden.
const escondidoNaImpressao = (el: Element | undefined | null) => {
  for (let n: Element | null = el ?? null; n; n = n.parentElement) if (n.classList.contains('print:hidden')) return true
  return false
}
const celulas = (tr: Element) => [...tr.children].map(c => c.textContent?.trim() ?? '')

test('Imprimir chama a impressão do navegador uma vez, sem abrir janela nem baixar arquivo', async () => {
  await montar()
  await clicar(botaoImprimir())
  assert.equal(impressoes, 1)
  assert.equal(aberturas.length, 0)
  assert.equal(document.querySelectorAll('a[download]').length, 0)
})

test('a área impressa é só a tabela do período: seis colunas na ordem, uma linha por nota, sem filtros e com um botão só, o da NF', async () => {
  await montar()
  const area = areaImpressa()
  assert.ok(area, 'área de impressão')
  assert.deepEqual([...area.querySelectorAll('th')].map(th => th.textContent?.trim()),
    ['Data', 'Hora', 'Quem registrou', 'NF', 'Entradas', 'Movidas'])
  assert.deepEqual([...area.querySelectorAll('tbody tr')].map(celulas), [
    ['08/12/2026', '10:05', 'Ana', '9902', '2', '1'],
    ['05/12/2026', '10:00', 'Bruno', '9901', '1', '0'],
  ])
  assert.equal(area.querySelectorAll('select, input').length, 0)
  const botoes = [...area.querySelectorAll('button')]
  assert.equal(botoes.length, 2)
  assert.ok(botoes.every(b => b.closest('td')?.cellIndex === 3), 'botão fora da coluna NF')
})

test('Loja, De, Até e o botão Imprimir têm a marcação print:hidden', async () => {
  await montar()
  const campos = [...document.querySelectorAll('select, input[type="date"]')]
  assert.equal(campos.length, 3)
  for (const campo of campos) assert.ok(escondidoNaImpressao(campo), campo.outerHTML)
  assert.ok(escondidoNaImpressao(botaoImprimir()), 'botão Imprimir')
})

test('sem linhas no período, Imprimir fica desabilitado e não chama a impressão', async () => {
  respostaDaAcao = { importacoes: [] }
  await montar()
  assert.match(document.body.textContent ?? '', /Nenhuma entrada no período/)
  assert.equal(botaoImprimir()?.disabled, true)
  await clicar(botaoImprimir())
  assert.equal(impressoes, 0)
})

test('o CSS da aba tem a regra de @media print com o corpo escondido e a área visível (o texto da regra; o papel não é verificado aqui)', async () => {
  await montar()
  const css = [...document.querySelectorAll('style')].map(s => s.textContent ?? '').join('\n')
  assert.match(css, /@media print\s*\{[\s\S]*body \*\s*\{\s*visibility:\s*hidden/)
  assert.match(css, /#importacoes-impressao[\s\S]*visibility:\s*visible/)
})
