// Tabela (desktop) e lista (celular) de modelos da Precificação (#683): quem conta como "sem valor em 12x"
// e o que cada linha mostra no padrão à vista + 12x. As actions são a fronteira de fora.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import type { TaxasDaTela } from '../actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const nada = async () => ({ ok: true, dados: undefined })
const alternar = mock.fn(async (..._a: unknown[]) => ({ ok: true, dados: undefined }))
const excluir = mock.fn(async (..._a: unknown[]) => ({ ok: true, dados: undefined }))
const salvarTaxas = mock.fn(async (..._a: unknown[]) => ({ ok: true, dados: undefined }))
mock.module('../actions', { namedExports: {
  salvarTaxasAction: salvarTaxas, salvarPrecoAction: nada, salvarPadraoSimuladorAction: nada, toggleAtivoAction: alternar,
  excluirModeloAction: excluir, previaImportacaoAction: nada, importarPrecosAction: nada, salvarEntradaMinimaReservaAction: nada,
  previaCopiaPrecosAction: nada, copiarPrecosAction: nada,
} })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  alternar.mock.resetCalls()
  excluir.mock.resetCalls()
  salvarTaxas.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const TAXAS = {
  taxasCartao: {}, taxasDebito: {}, taxasLink: {}, taxasFinanciamento: {},
  freteValorKm: '3.00', freteKmGratis: 40, freteValorFixo: '0.00', imposto: '0.06', custoPixTaxa: '0',
}
const modelo = (id: string, extra: Partial<Record<string, unknown>>) => ({
  id, precId: `p-${id}`, doCatalogo: true, nome: id, marca: null, valorMinimo: '10000.00', custo: null,
  valor12x: null, ativo: true, estoqueDisponivel: 0, ...extra,
})
const MODELOS = [
  modelo('COM12X', { valor12x: '12000.00', custo: '8000.00' }),
  modelo('ATIVOSEM', {}),
  modelo('INATIVOSEM', { ativo: false }),
  modelo('SEMPRECO', { precId: null, valorMinimo: null }),
]

async function montar(padraoSimulador: 'taxas' | 'avista_12x', copiarPara?: { id: string; nome: string }[], taxasIniciais: TaxasDaTela = TAXAS) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { PrecificacaoClient } = await import('./precificacao-client')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  // `taxas` troca entre renders: é o que a página manda de novo depois do `revalidatePath` de uma action.
  const render = (taxas: TaxasDaTela = TAXAS) => act(async () => {
    root.render(createElement(PrecificacaoClient, { lojaId: 'loja-1', lojaNome: 'Loja A', taxas, modelos: MODELOS, padraoSimulador, lojasEntradaMinima: [], copiarPara }))
  })
  await render(taxasIniciais)
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return { render }
}

const texto = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/ /g, ' ')
const linhaDaTabela = (nome: string) => [...document.querySelectorAll('tbody tr')].find(tr => texto(tr.querySelector('td')).startsWith(nome))
const itemDaLista = (nome: string) => [...document.querySelectorAll('ul[aria-label="Modelos"] > li')].find(li => texto(li).startsWith(nome))

test('só o modelo com preço, ativo e sem 12x conta como "sem valor em 12x"', async () => {
  await montar('avista_12x')
  assert.match(texto(document.body), /1 ativo sem valor em 12x/)
  assert.match(texto(document.body), /1 modelo ativo está sem valor em 12x/)
})

test('tabela: total e parcela de quem tem 12x; "Sem valor" só no ativo com preço', async () => {
  await montar('avista_12x')
  assert.match(texto(linhaDaTabela('COM12X')), /R\$ 12\.000,00\s*12x de R\$ 1\.000,00/)
  assert.match(texto(linhaDaTabela('ATIVOSEM')), /Sem valor/)
  assert.doesNotMatch(texto(linhaDaTabela('INATIVOSEM')), /Sem valor/)
  assert.doesNotMatch(texto(linhaDaTabela('SEMPRECO')), /Sem valor/)
})

test('lista do celular: nome, PIX e "12x de" ou "Sem valor em 12x"', async () => {
  await montar('avista_12x')
  assert.equal(document.querySelectorAll('ul[aria-label="Modelos"] > li').length, 4)
  assert.match(texto(itemDaLista('COM12X')), /R\$ 10\.000,00/)
  assert.match(texto(itemDaLista('COM12X')), /12x de R\$ 1\.000,00/)
  assert.match(texto(itemDaLista('ATIVOSEM')), /Sem valor em 12x/)
  assert.doesNotMatch(texto(itemDaLista('INATIVOSEM')), /Sem valor em 12x/)
  assert.match(texto(itemDaLista('SEMPRECO')), /Definir preço/)
})

test('padrão das taxas: sem coluna, sem contagem e sem 12x na lista', async () => {
  await montar('taxas')
  assert.doesNotMatch(texto(document.body), /sem valor em 12x/i)
  assert.ok(![...document.querySelectorAll('th')].some(th => /12x/.test(texto(th))))
  assert.doesNotMatch(texto(itemDaLista('COM12X')), /12x/)
})

test('lista do celular: custo, PIX e margem com rótulo', async () => {
  await montar('taxas')
  const item = texto(itemDaLista('COM12X'))
  assert.match(item, /Custo\s*R\$ 8\.000,00/)
  assert.match(item, /Valor mínimo \(PIX\)\s*R\$ 10\.000,00/)
  assert.match(item, /Margem\s*R\$ 2\.000,00 \(20\.0%\)/)
  assert.match(texto(itemDaLista('ATIVOSEM')), /Custo\s*Sem custo/)
})

test('"sem preço" cita a loja da tela, não o grupo', async () => {
  await montar('taxas')
  assert.match(texto(document.body), /1 sem preço em Loja A/)
})

test('ativar e limpar o preço mandam a loja da tela junto com o id do preço', async () => {
  await montar('taxas')
  const botaoDe = (nome: string, titulo: string) => linhaDaTabela(nome)!.querySelector(`button[title="${titulo}"]`)
  await clicar(botaoDe('ATIVOSEM', 'Desativar'))
  assert.deepEqual(alternar.mock.calls.map(c => c.arguments), [['loja-1', 'p-ATIVOSEM', false]])
  globalThis.confirm = () => true
  await clicar(botaoDe('ATIVOSEM', 'Limpar preço'))
  assert.deepEqual(excluir.mock.calls.map(c => c.arguments), [['loja-1', 'p-ATIVOSEM']])
})

const botaoCopiar = () => [...document.querySelectorAll('button')].find(b => texto(b).includes('Copiar para outras lojas'))

test('o botão "Copiar para outras lojas" só aparece quando a página manda lojas de destino (chave ligada e seletor)', async () => {
  await montar('taxas')
  assert.equal(botaoCopiar(), undefined, 'sem a prop, a Precificação é a de hoje')
  await montar('taxas', [])
  assert.equal(botaoCopiar(), undefined, 'lista vazia, igual')
})

test('com lojas de destino o botão fica ao lado de "Importar planilha" e abre o diálogo da loja da tela, sem a loja da tela entre as marcáveis', async () => {
  await montar('taxas', [{ id: 'loja-2', nome: 'Loja B' }, { id: 'loja-3', nome: 'Loja C' }])
  const botoes = [...document.querySelectorAll('button')].map(b => texto(b).trim())
  assert.ok(botoes.indexOf('Copiar para outras lojas') === botoes.indexOf('Importar planilha') + 1)
  await clicar(botaoCopiar())
  assert.match(texto(document.body), /Os preços de Loja A vão para as lojas que você marcar/)
  assert.ok(document.querySelector('input[aria-label="Loja B"]') && document.querySelector('input[aria-label="Loja C"]'))
  assert.equal(document.querySelector('input[aria-label="Loja A"]'), null)
})

// Grupo no fluxo por conta (#634, PR10a): a tela abre sem o campo do custo do PIX (`custoPixTaxa: null`). Se o grupo sair do fluxo com a tela aberta,
// o `revalidatePath` manda o custo de verdade: o campo tem de nascer com ele, senão o 2º Salvar grava 0 sobre o custo do grupo.
test('o grupo sai do fluxo por conta com a tela aberta: o campo do custo do PIX mostra o custo do grupo e o Salvar manda esse custo, não 0', async () => {
  const t = await montar('taxas', undefined, { ...TAXAS, custoPixTaxa: null })
  assert.equal(document.getElementById('custo-pix'), null)
  await t.render({ ...TAXAS, custoPixTaxa: '0.003000' })
  const campo = document.getElementById('custo-pix') as HTMLInputElement | null
  assert.equal(campo?.value, '0,3')
  await clicar([...document.querySelectorAll('button')].find(b => texto(b).trim() === 'Salvar taxas'))
  assert.equal(salvarTaxas.mock.calls.length, 1)
  assert.equal((salvarTaxas.mock.calls[0].arguments[1] as { custoPixTaxa?: string }).custoPixTaxa, '0.003')
})
