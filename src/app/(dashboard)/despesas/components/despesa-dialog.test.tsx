// Diálogo da despesa (#631, PR4): a despesa antiga lançada na loja que virou CD abre mostrando o CD, mesmo com a lista de lojas sem ele.
// A action, o roteador e o aviso são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo } from '@/test/dialogo-em-tela'
import { escolher } from '@/test/eventos-dom'
import type { DespesaRow } from '../types'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Dados = { lojaId: string | null }
const criar = mock.fn(async (_d: Dados): Promise<ResultadoAction> => ({ ok: true, dados: undefined }))
const editar = mock.fn(async (_id: string, _d: Dados): Promise<ResultadoAction> => ({ ok: true, dados: undefined }))
const toast = { success: mock.fn(), error: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: { criarDespesaAction: criar, editarDespesaAction: editar } }),
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh: () => {} }) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [criar, editar, ...Object.values(toast)]) m.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const LOJAS = [{ id: 'loja-1', nome: 'Loja Centro' }, { id: 'loja-2', nome: 'Loja Norte' }]
const DESPESA_DO_CD: DespesaRow = {
  id: 'd1', lojaId: 'cd-1', lojaNome: 'Depósito Central', categoria: 'Aluguel', beneficiario: null, descricao: null,
  valor: '100.00', data: '2026-10-05', formaPagamento: 'PIX', banco: 'Itaú', usuarioNome: null, origem: 'manual', operacional: true,
}
const DESPESA_DA_LOJA: DespesaRow = { ...DESPESA_DO_CD, lojaId: 'loja-1', lojaNome: 'Loja Centro' }

async function montar(modo: 'criar' | 'editar', inicial?: DespesaRow) {
  const { DespesaDialog } = await import('./despesa-dialog')
  const t = await montarDialogo(DespesaDialog, {
    lojas: LOJAS, categorias: ['Aluguel'], categoriasComBeneficiario: [], beneficiarios: [], modo, inicial, open: true,
  })
  montados.push(t.desmontar)
  return t
}

const seletorDaLoja = () => {
  const s = [...document.querySelectorAll('select')].find(el => el.options[0]?.textContent === 'Geral — empresa toda')
  assert.ok(s, 'seletor da loja não encontrado')
  return s
}
const textos = (s: HTMLSelectElement) => [...s.options].map(o => o.textContent)

test('editar despesa antiga do CD: o seletor abre com o nome do CD escolhido e o Salvar manda o CD, não "Geral"', async () => {
  const t = await montar('editar', DESPESA_DO_CD)
  assert.equal(seletorDaLoja().selectedOptions[0].textContent, 'Depósito Central')
  await t.clique('Salvar')
  assert.equal(editar.mock.callCount(), 1)
  assert.equal(editar.mock.calls[0].arguments[1].lojaId, 'cd-1')
})

test('editar despesa de loja comum da lista: nenhuma opção a mais, nem repetida', async () => {
  await montar('editar', DESPESA_DA_LOJA)
  assert.deepEqual(textos(seletorDaLoja()), ['Geral — empresa toda', 'Loja Centro', 'Loja Norte'])
  assert.equal(seletorDaLoja().selectedOptions[0].textContent, 'Loja Centro')
})

test('lançar despesa nova: nenhuma opção a mais, e abre em "Geral"', async () => {
  await montar('criar')
  assert.deepEqual(textos(seletorDaLoja()), ['Geral — empresa toda', 'Loja Centro', 'Loja Norte'])
  assert.equal(seletorDaLoja().value, '')
})

test('editar despesa do CD e escolher "Geral": o envio vai sem loja', async () => {
  const t = await montar('editar', DESPESA_DO_CD)
  await escolher(seletorDaLoja(), '')
  assert.equal(seletorDaLoja().selectedOptions[0].textContent, 'Geral — empresa toda')
  await t.clique('Salvar')
  assert.equal(editar.mock.callCount(), 1)
  assert.equal(editar.mock.calls[0].arguments[1].lojaId, null)
})
