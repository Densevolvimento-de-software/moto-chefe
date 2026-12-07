// Itens do diálogo "Nova venda de peças": subtotal, total, aviso de estoque, preço ajustado pelo gestor e o que a
// action recebe. Escritos antes de a lógica dos itens sair do diálogo (#422): descrevem o que a venda já fazia.
// As actions são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { digitar } from '@/test/eventos-dom'
import { botao, clicar, esperar, montarDialogo } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()

const registrar = mock.fn(async (_pedido: unknown) => ({ ok: true as const, dados: { aguardandoAprovacao: false, id: 'v-1' } }))
const mocks = [
  mock.module('../actions', { namedExports: {
    registrarVendaPecaAction: (pedido: unknown) => registrar(pedido),
    editarVendaPecaAction: async () => ({ ok: true, dados: { aguardandoAprovacao: false } }),
    carregarVendaPecaParaEdicaoAction: async () => ({ ok: false, erro: 'não usado' }),
    criarPecaAction: async () => ({ ok: false, erro: 'não usado' }),
    atualizarPecaAction: async () => ({ ok: false, erro: 'não usado' }),
  } }),
  mock.module('@/components/use-maquininhas', { namedExports: { useMaquininhas: () => [] } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {} } } }),
]

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  registrar.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const PECAS = [
  { id: 'p-1', nome: 'Retrovisor', valor: '50.00', quantidadeEstoque: 5 },
  { id: 'p-2', nome: 'Pedal', valor: '20.00', quantidadeEstoque: 1 },
]

const SALDOS_DA_CENTRO = PECAS.map(p => ({ lojaId: 'l-centro', pecaId: p.id, quantidade: p.quantidadeEstoque }))

async function montar(podeDefinirPreco: boolean, saldos: { lojaId: string; pecaId: string; quantidade: number }[] = SALDOS_DA_CENTRO) {
  const { VendaPecaDialog } = await import('./venda-peca-dialog')
  const t = await montarDialogo(VendaPecaDialog as never, {
    pecas: PECAS, saldos, lojas: [{ id: 'l-centro', nome: 'Loja Centro' }], lojaUsuarioId: 'l-centro', isAdmin: false, podeDefinirPreco,
  } as never)
  montados.push(t.desmontar)
  await t.act(async () => { clicar(botao('Nova venda')); await esperar(50) })
  return t
}

// O formato de moeda usa espaço não separável: compara com espaço comum.
const tela = () => (document.body.textContent ?? '').replace(/\s/g, ' ')
const campoBusca = () => document.querySelector('input[placeholder="Digite o nome da peça…"]') as HTMLInputElement
const campoDe = (rotulo: string) => [...document.querySelectorAll('label')]
  .find(l => (l.textContent ?? '').trim() === rotulo)?.parentElement?.querySelector('input') as HTMLInputElement
type Teste = Awaited<ReturnType<typeof montar>>

async function escolherPeca(t: Teste, busca: string, nome: string) {
  await digitar(campoBusca(), busca)
  await t.act(async () => { clicar([...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes(nome))); await esperar(20) })
}

test('escolher a peça mostra o subtotal e o total com o preço do catálogo', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Qtd'), '2')
  assert.match(tela(), /Subtotal: R\$ 100,00/)
  assert.match(tela(), /Total: R\$ 100,00/)
})

test('quantidade acima do saldo avisa o estoque disponível', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Pedal', 'Pedal')
  await digitar(campoDe('Qtd'), '3')
  assert.match(tela(), /estoque insuficiente \(disponível: 1\)/)
})

test('peça com saldo só em outra loja avisa disponível 0 na loja da venda', async () => {
  const t = await montar(false, [{ lojaId: 'l-norte', pecaId: 'p-2', quantidade: 9 }])
  await escolherPeca(t, 'Pedal', 'Pedal')
  assert.match(tela(), /estoque insuficiente \(disponível: 0\)/)
})

test('gestor muda o valor: subtotal usa o valor novo e o aviso lembra o preço do catálogo', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '40,00')
  assert.match(tela(), /Subtotal: R\$ 40,00 — preço ajustado \(catálogo: R\$ 50,00\)/)
})

test('trocar a peça de uma linha descarta o valor ajustado da anterior', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '40,00')
  await t.act(async () => { clicar(document.querySelector('button[title="Trocar peça"]')); await esperar(20) })
  await escolherPeca(t, 'Pedal', 'Pedal')
  assert.match(tela(), /Subtotal: R\$ 20,00/)
  assert.doesNotMatch(tela(), /preço ajustado/)
})

test('o total soma as linhas e remover uma linha tira o subtotal dela', async () => {
  const t = await montar(false)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await t.act(async () => { clicar(botao('Adicionar item')); await esperar(20) })
  await escolherPeca(t, 'Pedal', 'Pedal')
  assert.match(tela(), /Total: R\$ 70,00/)
  await t.act(async () => { clicar(document.querySelectorAll('button[aria-label="Remover item"]')[1]); await esperar(20) })
  assert.match(tela(), /Total: R\$ 50,00/)
})

test('vendedor (sem poder de preço) não vê o campo de valor; a action recebe só peça e quantidade', async () => {
  const t = await montar(false)
  assert.equal(campoDe('Valor unit.'), undefined)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(document.querySelector('input[placeholder="0,00"]') as HTMLInputElement, '50,00')
  await t.act(async () => { clicar(botao('Registrar Venda')); await esperar(50) })
  const pedido = registrar.mock.calls[0].arguments[0] as { itens: object[] }
  assert.deepEqual(pedido.itens, [{ pecaId: 'p-1', quantidade: 1 }])
})

test('gestor com valor ajustado: a action recebe o valor unitário', async () => {
  const t = await montar(true)
  await escolherPeca(t, 'Retrov', 'Retrovisor')
  await digitar(campoDe('Valor unit.'), '40,00')
  await digitar(document.querySelector('input[placeholder="0,00"]') as HTMLInputElement, '40,00') // o do pagamento
  await t.act(async () => { clicar(botao('Registrar Venda')); await esperar(50) })
  const pedido = registrar.mock.calls[0].arguments[0] as { itens: object[] }
  assert.deepEqual(pedido.itens, [{ pecaId: 'p-1', quantidade: 1, valorUnitario: 40 }])
})
