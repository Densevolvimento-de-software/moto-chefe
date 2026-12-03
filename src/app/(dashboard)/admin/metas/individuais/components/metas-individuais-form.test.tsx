// Tela de definir metas individuais (#443): uma linha por vendedor, Salvar envia o mês inteiro, vazio ou zero
// apaga, valor que não dá para ler não vai ao servidor. A action é a fronteira de fora (mock); a tela roda de verdade.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados?: unknown } | { ok: false; erro: string }
// A resposta da próxima chamada fica numa variável e volta ao padrão no afterEach (não usar mockImplementationOnce).
const PADRAO = async (): Promise<Resposta> => ({ ok: true, dados: undefined })
let resposta: () => Promise<Resposta> = PADRAO
const salvar = mock.fn(async (_ano: unknown, _mes: unknown, _linhas: unknown): Promise<Resposta> => resposta())
mock.module('../../metas-individuais-actions', { namedExports: {
  salvarMetasIndividuaisDoMesAction: (ano: unknown, mes: unknown, linhas: unknown) => salvar(ano, mes, linhas),
} })
mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh: () => {} }) } })

const VENDEDORES = [
  { usuarioId: 'v1', nome: 'Vendedor A', meta: 120000, vendido: 50400 },
  { usuarioId: 'v2', nome: 'Vendedor B', meta: 90000, vendido: 91200 },
  { usuarioId: 'v3', nome: 'Vendedor C', meta: null, vendido: 12300 },
]

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  salvar.mock.resetCalls()
  resposta = PADRAO
  for (const desmontar of montados.splice(0)) await desmontar()
})

async function montar(linhas = VENDEDORES) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MetasIndividuaisForm } = await import('./metas-individuais-form')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(MetasIndividuaisForm, { ano: 2026, mes: 12, linhas })) })
  const esperar = () => act(() => new Promise(r => setTimeout(r, 30)))
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return {
    clique: async (el: Element | null | undefined) => { await clicar(el); await esperar() },
    digitarEm: async (el: HTMLInputElement, texto: string) => { await act(async () => { digitar(el, texto) }) },
    esperar,
  }
}

const campo = (nome: string) => {
  const el = document.querySelector<HTMLInputElement>(`input[aria-label="Meta de ${nome}"]`)
  assert.ok(el, `campo de ${nome}`)
  return el
}
const botao = (rotulo: string) => {
  const el = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === rotulo)
  assert.ok(el, `botão ${rotulo}`)
  return el
}
const linhaDe = (nome: string) => {
  const tr = campo(nome).closest('tr')
  assert.ok(tr, `linha de ${nome}`)
  return tr
}

test('Salvar envia o valor de cada vendedor, não só do último campo editado', async () => {
  const t = await montar()
  await t.digitarEm(campo('Vendedor B'), 'R$ 95.000,00')
  await t.clique(botao('Salvar metas'))
  assert.equal(salvar.mock.callCount(), 1)
  const [ano, mes, linhas] = salvar.mock.calls[0].arguments
  assert.equal(ano, 2026)
  assert.equal(mes, 12)
  assert.deepEqual(linhas, [
    { usuarioId: 'v1', valor: 120000 },
    { usuarioId: 'v2', valor: 95000 },
    { usuarioId: 'v3', valor: null },
  ])
})

test('valor que não dá para ler: a frase aparece na linha e nada vai ao servidor', async () => {
  const t = await montar()
  await t.digitarEm(campo('Vendedor A'), 'abc')
  await t.clique(botao('Salvar metas'))
  assert.equal(salvar.mock.callCount(), 0)
  assert.ok(linhaDe('Vendedor A').textContent?.includes('Meta inválida: informe um valor em reais, sem negativo'))
})

test('Cancelar desfaz as edições: os campos voltam aos valores salvos e nada vai ao servidor', async () => {
  const t = await montar()
  await t.digitarEm(campo('Vendedor A'), '1000')
  await t.clique(botao('Cancelar'))
  assert.equal(campo('Vendedor A').value, 'R$ 120.000,00')
  assert.equal(campo('Vendedor C').value, '')
  assert.equal(salvar.mock.callCount(), 0)
})

test('o servidor recusa: a frase dele aparece e os valores digitados continuam na tela', async () => {
  resposta = async () => ({ ok: false, erro: 'Vendedor não encontrado' })
  const t = await montar()
  await t.digitarEm(campo('Vendedor A'), '1000')
  await t.clique(botao('Salvar metas'))
  assert.ok(document.body.textContent?.includes('Vendedor não encontrado'))
  assert.equal(campo('Vendedor A').value, '1000')
})

test('enquanto salva: o botão muda para Salvando e um segundo clique não envia de novo', async () => {
  let liberar: (r: Resposta) => void = () => {}
  resposta = () => new Promise<Resposta>(r => { liberar = r })
  const t = await montar()
  await t.clique(botao('Salvar metas'))
  await t.clique(botao('Salvando…'))
  assert.equal(salvar.mock.callCount(), 1)
  liberar({ ok: true, dados: undefined })
  await t.esperar()
})

test('salvou: a tela confirma com "Metas salvas"', async () => {
  const t = await montar()
  await t.clique(botao('Salvar metas'))
  assert.ok(document.body.textContent?.includes('Metas salvas'))
})

test('grupo sem vendedor ativo: a tela diz isso, sem tabela vazia', async () => {
  await montar([])
  assert.ok(document.body.textContent?.includes('Nenhum vendedor ativo neste grupo.'))
  assert.equal(document.querySelector('table'), null)
})

test('cada linha mostra o nome, a meta do mês em R$ e o já vendido líquido; o cabeçalho diz "Já vendeu"', async () => {
  await montar()
  const linhas = [...document.querySelectorAll('tbody tr')]
  assert.equal(linhas.length, 3)
  // O Intl põe espaço não quebrável (U+00A0) entre "R$" e o número; o teste compara com espaço comum.
  const celulas = (i: number) => [...linhas[i]!.querySelectorAll('td')].map(td => td.textContent?.trim().replace(/\u00a0/g, ' '))
  assert.deepEqual(celulas(0), ['Vendedor A', '', 'R$ 50.400,00'])
  assert.equal(campo('Vendedor A').value, 'R$ 120.000,00')
  assert.deepEqual(celulas(1), ['Vendedor B', '', 'R$ 91.200,00'])
  assert.equal(campo('Vendedor B').value, 'R$ 90.000,00')
  assert.deepEqual(celulas(2), ['Vendedor C', '', 'R$ 12.300,00'])
  assert.equal(campo('Vendedor C').value, '')
  const cabecalho = [...document.querySelectorAll('thead th')].map(th => th.textContent?.trim())
  assert.ok(cabecalho.includes('Já vendeu (líquido)'), `cabeçalho: ${cabecalho.join(' | ')}`)
})

test('depois de salvar, editar um campo tira "Metas salvas": a tela não mostra confirmação de um valor que já mudou', async () => {
  const t = await montar()
  await t.clique(botao('Salvar metas'))
  assert.ok(document.body.textContent?.includes('Metas salvas'))
  await t.digitarEm(campo('Vendedor B'), 'R$ 95.000,00')
  assert.equal(document.body.textContent?.includes('Metas salvas'), false)
})

test('enquanto salva, os campos e Cancelar ficam desabilitados: não dá para editar um valor que o envio não levou', async () => {
  let liberar: (r: Resposta) => void = () => {}
  resposta = () => new Promise<Resposta>(r => { liberar = r })
  const t = await montar()
  await t.clique(botao('Salvar metas'))
  assert.equal(campo('Vendedor A').disabled, true)
  assert.equal(campo('Vendedor B').disabled, true)
  assert.equal(campo('Vendedor C').disabled, true)
  assert.equal(botao('Cancelar').disabled, true)
  liberar({ ok: true, dados: undefined })
  await t.esperar()
  assert.equal(campo('Vendedor A').disabled, false)
})
