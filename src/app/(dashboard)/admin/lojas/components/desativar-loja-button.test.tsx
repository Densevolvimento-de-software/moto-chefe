// Botão Desativar loja: a recusa que a action devolve como valor aparece no toast com a frase do servidor,
// e a loja não é dada como desativada (#404). Action e toast são a fronteira de fora.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)
// O botão confirma com o confirm() do navegador antes de chamar a action; o montarDom não o instala.
const g = globalThis as { confirm?: () => boolean }
g.confirm = () => true
after(() => { delete g.confirm })

const desativar = mock.fn(async (_id: string): Promise<ResultadoAction> => ({ ok: true, dados: undefined }))
const toast = { success: mock.fn(), error: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: { desativarLojaAction: (id: string) => desativar(id) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [desativar, ...Object.values(toast)]) m.mock.resetCalls()
  desativar.mock.mockImplementation(async () => ({ ok: true, dados: undefined }))
  for (const d of montados.splice(0)) await d()
})

async function montar() {
  const { DesativarLojaButton } = await import('./desativar-loja-button')
  const t = await montarDialogo(DesativarLojaButton, { lojaId: 'loja-1' })
  montados.push(t.desmontar)
  return t
}

test('recusa do servidor aparece no toast com a frase e não diz que desativou', async () => {
  const frase = 'Loja possui 1 moto(s) ativa(s). Transfira-as antes de desativar.'
  desativar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar()

  await t.clique('Desativar')

  assert.deepEqual(desativar.mock.calls.map(c => c.arguments[0]), ['loja-1'])
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), [frase])
  assert.equal(toast.success.mock.callCount(), 0)
})

test('desativou: toast de sucesso, sem erro', async () => {
  const t = await montar()

  await t.clique('Desativar')

  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Loja desativada.'])
  assert.equal(toast.error.mock.callCount(), 0)
})
