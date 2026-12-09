// Seletor de peça: o cadastro de peça nova na lista é opcional (#422). Quem não passa `onPecaCriada`
// (o orçamento, que não grava nada) não vê o botão; a venda, que passa, continua vendo.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { digitar } from '@/test/eventos-dom'
import { botao, clicar, esperar, montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()

// Captura o envio do cadastro: o teste confere a loja que o form manda ao servidor.
const criarPeca = mock.fn(async (_entrada: unknown) => ({ ok: true as const, dados: { id: 'n-9', nome: 'Capacete', valor: '0.00', quantidadeEstoque: 0 } }))

const mocks = [
  mock.module('../actions', { namedExports: {
    criarPecaAction: (entrada: unknown) => criarPeca(entrada),
    atualizarPecaAction: async () => ({ ok: false, erro: 'não usado' }),
  } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {} } } }),
]

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  criarPeca.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})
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

test('sem onPecaCriada a lista não oferece cadastro e continua achando as peças', async () => {
  const t = await montar({})
  await t.act(async () => { campo().focus(); await esperar(20) })
  await digitar(campo(), 'zzz')
  assert.match(textoDaLista(), /Nenhuma peça com esse nome/)
  assert.doesNotMatch(textoDaLista(), /Cadastrar/)
  await digitar(campo(), 'retrov')
  assert.match(textoDaLista(), /Retrovisor/)
})

test('cadastrar com a loja escolhida manda o id dessa loja ao criarPecaAction', async () => {
  const t = await montar({ onPecaCriada: () => {}, lojaEstoque: { id: 'l-norte', nome: 'Loja Norte' } })
  await t.act(async () => { clicar(campo()); campo().focus(); await esperar(20) })
  await digitar(campo(), 'Capacete')
  await t.act(async () => { clicar([...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('Cadastrar «Capacete»'))); await esperar(30) })
  await t.act(async () => { clicar(botao('Salvar')); await esperar(50) })
  assert.equal(criarPeca.mock.calls.length, 1)
  assert.equal((criarPeca.mock.calls[0].arguments[0] as { lojaId?: string | null }).lojaId, 'l-norte')
})

test('no balcão (estoqueInicial false) a peça nova nasce zerada na loja da venda, sem campo de estoque', async () => {
  const t = await montar({ onPecaCriada: () => {}, lojaEstoque: { id: 'l-norte', nome: 'Loja Norte' }, estoqueInicial: false })
  await t.act(async () => { clicar(campo()); campo().focus(); await esperar(20) })
  await digitar(campo(), 'Capacete')
  await t.act(async () => { clicar([...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('Cadastrar «Capacete»'))); await esperar(30) })
  assert.doesNotMatch(textoDaLista(), /Estoque em/)
  await t.act(async () => { clicar(botao('Salvar')); await esperar(50) })
  const enviado = criarPeca.mock.calls[0].arguments[0] as { lojaId?: string | null; quantidadeEstoque: number }
  assert.equal(enviado.lojaId, 'l-norte')
  assert.equal(enviado.quantidadeEstoque, 0)
})
