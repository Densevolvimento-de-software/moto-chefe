// A loja que o formulário de Caixa > Novo abre marcada (#631, PR4): a do cadastro, quando a página a manda; sem ela (sócio sem loja, ou
// com o CD no cadastro), a primeira da lista. Renderização no servidor, que já mostra a opção marcada.
import { after, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const stubs = [
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh: () => {}, push: () => {} }) } }),
  mock.module('../../actions', { namedExports: { criarLancamentoAction: async () => ({ ok: true, dados: undefined }) } }),
]
after(() => { for (const m of stubs) m.restore() })

let NovoLancamentoForm: typeof import('./novo-lancamento-form')['NovoLancamentoForm']
before(async () => { ;({ NovoLancamentoForm } = await import('./novo-lancamento-form')) })

const LOJAS = [{ id: 'loja-a', nome: 'Loja Centro' }, { id: 'loja-b', nome: 'Loja Norte' }]
const lojaMarcada = (lojaUsuarioId: string | null) => {
  const html = renderToStaticMarkup(createElement(NovoLancamentoForm, {
    lojas: LOJAS, lojaUsuarioId, isAdmin: true, categoriasEntrada: [], categoriasSaida: [],
  }))
  return /<option value="([^"]*)" selected="">Loja (?:Centro|Norte)<\/option>/.exec(html)?.[1]
}

test('com a loja do cadastro, abre nela', () => {
  assert.equal(lojaMarcada('loja-b'), 'loja-b')
})

test('sem loja no cadastro (a página não manda o CD), abre na primeira da lista', () => {
  assert.equal(lojaMarcada(null), 'loja-a')
})
