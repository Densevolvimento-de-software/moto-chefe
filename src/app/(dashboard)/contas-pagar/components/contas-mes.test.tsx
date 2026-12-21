// Lista do mês de Contas a Pagar (#964): a observação do cadastro aparece abaixo da linha de vencimento, no mês e nas atrasadas.
// As actions e o toast são a fronteira de fora; a lista só lê as ocorrências que recebe.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import type { OcorrenciaConta } from '../actions'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

mock.module('../actions', { namedExports: { marcarPagoAction: async () => undefined, editarValorOcorrenciaAction: async () => undefined } })
mock.module('sonner', { namedExports: { toast: { error: () => {}, success: () => {} } } })

const OBSERVACAO_LONGA = `Pix chave ${'a1b2c3d4'.repeat(8)} titular Fornecedor Sintético`

const ocorrencia = (parcial: Partial<OcorrenciaConta>): OcorrenciaConta => ({
  id: 'o-1', contaId: 'c-1', descricao: 'Aluguel do galpão', categoria: null, tipo: 'unica', lojaNome: null,
  competencia: '2026-09', vencimento: '2026-09-10', valor: '1500.00', pago: false, pagoEm: null, pagoPorNome: null,
  observacao: null, formulaBase: null, formulaPercentual: null, formulaMesRef: 'anterior', ...parcial,
})

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
})

async function montar(doMes: OcorrenciaConta[], atrasadas: OcorrenciaConta[] = []) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ContasMes } = await import('./contas-mes')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(ContasMes, { doMes, atrasadas, hoje: '2026-10-05' })) })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
}

/** Os parágrafos da linha da conta, na ordem da tela: descrição, vencimento e, se houver, a observação. */
function paragrafosDaLinha(descricao: string): string[] {
  const titulo = [...document.querySelectorAll('p')].find(p => p.textContent === descricao)
  assert.ok(titulo, `linha "${descricao}" não encontrada`)
  return [...titulo.parentElement!.querySelectorAll('p')].map(p => p.textContent ?? '')
}

test('conta do mês com observação mostra o texto inteiro numa linha própria abaixo do vencimento', async () => {
  await montar([ocorrencia({ observacao: OBSERVACAO_LONGA })])
  const [descricao, vencimento, observacao, ...resto] = paragrafosDaLinha('Aluguel do galpão')
  assert.equal(descricao, 'Aluguel do galpão')
  assert.match(vencimento, /^venc\. 10\/09/)
  assert.equal(observacao, OBSERVACAO_LONGA)
  assert.deepEqual(resto, [])
})

test('atrasada de mês anterior também mostra a observação', async () => {
  await montar([], [ocorrencia({ descricao: 'Internet da loja', competencia: '2026-08', vencimento: '2026-08-10', observacao: OBSERVACAO_LONGA })])
  assert.deepEqual(paragrafosDaLinha('Internet da loja').slice(2), [OBSERVACAO_LONGA])
})

test('conta sem observação fica só com a descrição e a linha de vencimento', async () => {
  await montar([
    ocorrencia({ id: 'o-1', descricao: 'Aluguel do galpão', observacao: OBSERVACAO_LONGA }),
    ocorrencia({ id: 'o-2', descricao: 'Energia', observacao: null }),
  ])
  assert.equal(paragrafosDaLinha('Energia').length, 2)
  assert.equal(paragrafosDaLinha('Aluguel do galpão').length, 3)
})
