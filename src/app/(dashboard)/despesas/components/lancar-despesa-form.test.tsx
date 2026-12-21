// Categorizar uma saída do banco (#631, PR4): a saída já lançada na loja que virou CD abre mostrando o CD no seletor, mesmo com a
// lista de lojas sem ele. As actions e o aviso são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { LIMITE_OBSERVACAO_SAIDA } from '@/lib/observacao-saida'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo } from '@/test/dialogo-em-tela'
import { clicar, digitar, escolher } from '@/test/eventos-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const lancar = mock.fn(async (..._a: unknown[]): Promise<ResultadoAction> => ({ ok: true, dados: undefined }))
const editar = mock.fn(async (..._a: unknown[]): Promise<ResultadoAction> => ({ ok: true, dados: undefined }))
const toast = { success: mock.fn(), error: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: {
    lancarDespesaOpenFinanceAction: lancar,
    editarCategorizacaoOpenFinanceAction: editar,
    cancelarCategorizacaoOpenFinanceAction: async () => {},
  } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [lancar, editar, ...Object.values(toast)]) m.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const LOJAS = [{ id: 'loja-1', nome: 'Loja Centro' }, { id: 'loja-2', nome: 'Loja Norte' }]
const LANCADA_NO_CD = {
  categoria: 'Aluguel', beneficiario: null, lojaId: 'cd-1', lojaNome: 'Depósito Central', lancadoPorNome: 'Ana', lancadoEm: null,
}

async function montar(jaLancado: typeof LANCADA_NO_CD | null, extra: { observacao?: string | null; podeCategorizar?: boolean } = {}) {
  const { LancarDespesaForm } = await import('./lancar-despesa-form')
  const t = await montarDialogo(LancarDespesaForm, {
    id: 's1', lojas: LOJAS, categorias: ['Aluguel'], categoriasComBeneficiario: [], beneficiarios: [], jaLancado, observacao: null, podeCategorizar: true,
    ...extra,
  })
  montados.push(t.desmontar)
  return t
}

const seletorDaLoja = () => {
  const s = [...document.querySelectorAll('select')].find(el => [...el.options].some(o => o.textContent === 'Geral — empresa'))
  assert.ok(s, 'seletor da loja não encontrado')
  return s
}
const textos = (s: HTMLSelectElement) => [...s.options].map(o => o.textContent)
const campoObservacao = () => document.querySelector<HTMLInputElement>('input[aria-label="Observação"]')
const botaoComTexto = (t: string) => [...document.querySelectorAll('button')].find(b => b.textContent === t)
const abrirEdicao = () => clicar(document.querySelector('button[title="Editar categorização"]'))

test('editar a categorização de saída lançada no CD: o seletor abre com o nome do CD escolhido e o Salvar manda o CD', async () => {
  await montar(LANCADA_NO_CD)
  await abrirEdicao()
  assert.equal(seletorDaLoja().selectedOptions[0].textContent, 'Depósito Central')
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent === 'Salvar'))
  assert.equal(editar.mock.callCount(), 1)
  assert.deepEqual(editar.mock.calls[0].arguments, ['s1', 'Aluguel', 'cd-1', null, ''])
})

test('saída lançada em loja comum da lista: nenhuma opção a mais, nem repetida', async () => {
  await montar({ ...LANCADA_NO_CD, lojaId: 'loja-1', lojaNome: 'Loja Centro' })
  await abrirEdicao()
  assert.deepEqual(textos(seletorDaLoja()), ['Loja...', 'Geral — empresa', 'Loja Centro', 'Loja Norte'])
  assert.equal(seletorDaLoja().selectedOptions[0].textContent, 'Loja Centro')
})

test('saída ainda sem lançamento: nenhuma opção a mais, e a "Loja..." fica desabilitada até escolher', async () => {
  await montar(null)
  assert.deepEqual(textos(seletorDaLoja()), ['Loja...', 'Geral — empresa', 'Loja Centro', 'Loja Norte'])
  assert.equal(seletorDaLoja().options[0].disabled, true)
})

test('saída do CD e escolher "Geral" depois: o Salvar manda sem loja', async () => {
  await montar(LANCADA_NO_CD)
  await abrirEdicao()
  await escolher(seletorDaLoja(), '')
  await clicar([...document.querySelectorAll('button')].find(b => b.textContent === 'Salvar'))
  assert.equal(editar.mock.callCount(), 1)
  assert.deepEqual(editar.mock.calls[0].arguments, ['s1', 'Aluguel', null, null, ''])
})

// Observação do operador (#761): vai como 5º argumento de lançar e de salvar; o servidor trata o vazio.
test('lançar com observação digitada: manda o texto no 5º argumento; sem digitar, manda vazio', async () => {
  await montar(null)
  await escolher(document.querySelector('select')!, 'Aluguel')
  await escolher(seletorDaLoja(), '')
  await clicar(botaoComTexto('Lançar'))
  assert.deepEqual(lancar.mock.calls[0].arguments, ['s1', 'Aluguel', null, null, ''])

  await digitar(campoObservacao()!, 'Conta de luz')
  await clicar(botaoComTexto('Lançar'))
  assert.deepEqual(lancar.mock.calls[1].arguments, ['s1', 'Aluguel', null, null, 'Conta de luz'])
})

test('editar saída lançada com observação: o campo abre com ela e o Salvar manda a nova', async () => {
  await montar(LANCADA_NO_CD, { observacao: 'X' })
  await abrirEdicao()
  assert.equal(campoObservacao()?.value, 'X')
  await digitar(campoObservacao()!, 'Y')
  await clicar(botaoComTexto('Salvar'))
  assert.deepEqual(editar.mock.calls[0].arguments, ['s1', 'Aluguel', 'cd-1', null, 'Y'])
})

test('saída pendente que guardou observação ao cancelar o lançamento: o campo do Lançar já vem com ela', async () => {
  await montar(null, { observacao: 'X' })
  assert.equal(campoObservacao()?.value, 'X')
})

test('quem não categoriza não vê o campo, na saída pendente nem na lançada', async () => {
  await montar(null, { observacao: 'X', podeCategorizar: false })
  assert.equal(campoObservacao(), null)
  await montados.pop()!()
  await montar(LANCADA_NO_CD, { observacao: 'X', podeCategorizar: false })
  assert.equal(campoObservacao(), null)
})

test('o campo da observação limita o texto ao máximo que o servidor aceita', async () => {
  await montar(null)
  assert.equal(campoObservacao()?.maxLength, LIMITE_OBSERVACAO_SAIDA)
})
