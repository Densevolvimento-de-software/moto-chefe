// Cadastro de conta a pagar (#631): a recusa do servidor (a do CD, por exemplo) chega ao usuário como aviso com a frase, sem
// anunciar sucesso nem limpar o que foi digitado; o cadastro aceito avisa e limpa. A action é a fronteira de fora.
// Lista de cadastradas (#964): a observação do cadastro aparece na célula da descrição.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'
import { botao } from '@/test/dialogo-em-tela'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'
import type { ContaRow } from '../actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados: undefined } | { ok: false; erro: string }
let resposta: Resposta = { ok: true, dados: undefined }
const avisos: { tipo: 'erro' | 'sucesso'; texto: string }[] = []
mock.module('../actions', { namedExports: { criarContaAction: async () => resposta, alternarContaAtivaAction: async () => undefined, excluirContaAction: async () => undefined } })
mock.module('sonner', { namedExports: { toast: {
  error: (texto: string) => { avisos.push({ tipo: 'erro', texto }) },
  success: (texto: string) => { avisos.push({ tipo: 'sucesso', texto }) },
} } })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  resposta = { ok: true, dados: undefined }
  avisos.length = 0
})

const conta = (parcial: Partial<ContaRow>): ContaRow => ({
  id: 'c-1', descricao: 'Aluguel do galpão', categoria: null, tipo: 'unica', valor: '1500.00', dataVencimento: '2026-09-10',
  diaVencimento: null, formulaBase: null, formulaPercentual: null, formulaMesRef: 'anterior', inicio: null, fim: null,
  ativo: true, observacao: null, lojaId: null, lojaNome: null, ...parcial,
})

async function montar(contas: ContaRow[] = []) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ContasCadastro } = await import('./contas-cadastro')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(ContasCadastro, { contas, lojas: [{ id: 'l-1', nome: 'Loja' }], mes: '2026-12' })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
}

const campo = (placeholder: string) => document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!

async function preencherECadastrar() {
  await digitar(campo('Ex.: Imposto sobre vendas'), 'Aluguel do galpão')
  await digitar(campo('0,00'), '10')
  await clicar(botao('Cadastrar conta'))
}

test('recusa do servidor mostra a frase como aviso, sem anunciar sucesso e mantendo o que foi digitado', async () => {
  await montar()
  resposta = { ok: false, erro: FRASE_CD_SO_MOTO }
  await preencherECadastrar()
  assert.deepEqual(avisos, [{ tipo: 'erro', texto: FRASE_CD_SO_MOTO }])
  assert.equal(campo('Ex.: Imposto sobre vendas').value, 'Aluguel do galpão')
})

test('cadastro aceito avisa o sucesso e limpa a descrição', async () => {
  await montar()
  await preencherECadastrar()
  assert.deepEqual(avisos, [{ tipo: 'sucesso', texto: 'Conta cadastrada' }])
  assert.equal(campo('Ex.: Imposto sobre vendas').value, '')
})

test('conta cadastrada com observação mostra o texto na célula da descrição; a sem observação fica como antes', async () => {
  const observacao = `Pix chave ${'a1b2c3d4'.repeat(8)} titular Fornecedor Sintético`
  await montar([
    conta({ id: 'c-1', descricao: 'Aluguel do galpão', observacao }),
    conta({ id: 'c-2', descricao: 'Energia', observacao: null }),
  ])
  const paragrafosDaCelula = (descricao: string) => {
    const titulo = [...document.querySelectorAll('td p')].find(p => p.textContent === descricao)
    assert.ok(titulo, `linha "${descricao}" não encontrada`)
    return [...titulo.parentElement!.querySelectorAll('p')].map(p => p.textContent)
  }
  assert.deepEqual(paragrafosDaCelula('Aluguel do galpão').slice(2), [observacao])
  assert.equal(paragrafosDaCelula('Energia').length, 2)
})
