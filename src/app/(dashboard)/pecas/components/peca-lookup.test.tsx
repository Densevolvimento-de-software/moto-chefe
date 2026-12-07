// Seletor de peça: o cadastro de peça nova na lista é opcional (#422). Quem não passa `onPecaCriada`
// (o orçamento, que não grava nada) não vê o botão; a venda, que passa, continua vendo.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { digitar } from '@/test/eventos-dom'
import { clicar, esperar, montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()

const mocks = [
  mock.module('../actions', { namedExports: {
    criarPecaAction: async () => ({ ok: false, erro: 'não usado' }),
    atualizarPecaAction: async () => ({ ok: false, erro: 'não usado' }),
  } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {} } } }),
]

const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const desmontar of montados.splice(0)) await desmontar() })
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const PECAS = [{ id: 'p-1', nome: 'Retrovisor', valor: '50.00', quantidadeEstoque: 5 }]

async function montar(props: Record<string, unknown>) {
  const { PecaLookup } = await import('./peca-lookup')
  const t = await montarDialogo(PecaLookup as never, { pecas: PECAS, selecionada: null, onSelecionar: () => {}, ...props } as never)
  montados.push(t.desmontar)
  return t
}
const campo = () => document.querySelector('input[placeholder="Digite o nome da peça…"]') as HTMLInputElement
const textoDaLista = () => (document.body.textContent ?? '')

test('com onPecaCriada a lista oferece "Cadastrar nova peça"', async () => {
  const t = await montar({ onPecaCriada: () => {} })
  await t.act(async () => { clicar(campo()); campo().focus(); await esperar(20) })
  await digitar(campo(), 'zzz')
  assert.match(textoDaLista(), /Cadastrar «zzz»/)
})

test('nome que já está na lista, com outra caixa, não oferece "Cadastrar"', async () => {
  const t = await montar({ onPecaCriada: () => {} })
  await t.act(async () => { clicar(campo()); campo().focus(); await esperar(20) })
  await digitar(campo(), 'retrovisor')
  assert.match(textoDaLista(), /Retrovisor/)
  assert.doesNotMatch(textoDaLista(), /Cadastrar/)
})

test('sem onPecaCriada a lista não oferece cadastro e continua achando as peças', async () => {
  const t = await montar({})
  await t.act(async () => { campo().focus(); await esperar(20) })
  await digitar(campo(), 'zzz')
  assert.match(textoDaLista(), /Nenhuma peça com esse nome/)
  assert.doesNotMatch(textoDaLista(), /Cadastrar/)
  await digitar(campo(), 'retrov')
  assert.match(textoDaLista(), /Retrovisor/)
})
