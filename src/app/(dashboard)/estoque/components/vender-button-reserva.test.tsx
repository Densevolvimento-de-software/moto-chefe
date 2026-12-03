// Diálogo "Registrar Reserva" (#283): o mínimo da entrada é a porcentagem da loja da moto, nos três
// lugares da tela (chip do topo, dica do campo e mensagem de erro). As actions são a fronteira de fora;
// o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'
import { esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { espacoComum } from '@/test/espaco-comum'

const { desmontar: desmontarDom } = montarDom()

const TAXAS = { taxasCartao: {}, taxasDebito: {}, taxasLink: {}, taxasFinanciamento: {} }
const buscarPreco = mock.fn(async (_motoId: string) => ({ valorMinimoPix: 15000, entradaMinimaPct: 20, taxas: TAXAS }) as unknown)
const mocks = [
  mock.module('../../vendas/actions', { namedExports: {
    registrarVendaCompletaAction: async () => ({ ok: true, dados: undefined }),
    registrarReservaAction: async () => ({ ok: true, dados: undefined }),
    buscarPrecoMinimoAction: (id: string) => buscarPreco(id),
    buscarClientePorCpfAction: async () => null,
    solicitarAprovacaoVendaAction: async () => ({ ok: true, dados: undefined }),
  } }),
  mock.module('@/components/use-maquininhas', { namedExports: { useMaquininhas: () => [] } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: () => {} } } }),
]
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  buscarPreco.mock.resetCalls()
  for (const desmontar of montados.splice(0)) await desmontar()
})

const tela = () => espacoComum(textoDaTela())
const campoDaEntrada = () => [...document.querySelectorAll('label')].find(l => /Valor da Entrada/.test(l.textContent ?? ''))!.parentElement!.querySelector('input') as HTMLInputElement

const propsDoBotao = (props: { precoMinimoPix?: number; entradaMinimaPct?: number }) => ({
  motoId: 'moto-1', descricao: 'X12 Azul', vendedorId: 'v-1', vendedorNome: 'Vendedor', papel: 'vendedor', usuarios: [],
  soReserva: true, showLabel: true, origens: [], taxasVenda: props.precoMinimoPix ? TAXAS : undefined, ...props,
})

async function abrirReserva(props: { precoMinimoPix?: number; entradaMinimaPct?: number } = {}) {
  const { VenderButton } = await import('./vender-button')
  const t = await montarDialogo(VenderButton, propsDoBotao(props))
  montados.push(t.desmontar)
  const reservar = [...document.querySelectorAll('button')].find(b => /Reservar/.test(b.textContent ?? ''))
  await t.act(async () => { clicar(reservar); await esperar(30) })
  return { ...t, VenderButton }
}

test('com a porcentagem da loja vinda do detalhe da moto: chip, dica e erro usam os 20%', async () => {
  const t = await abrirReserva({ precoMinimoPix: 15000, entradaMinimaPct: 20 })
  assert.match(tela(), /Entrada: R\$ 3\.000,00 \(20%\)/)
  assert.match(tela(), /mín\. R\$ 3\.000,00 \(20% do preço PIX\)/)
  await digitar(campoDaEntrada(), '250000')
  await t.act(() => esperar(10))
  assert.match(tela(), /Mínimo de R\$ 3\.000,00 \(20% do preço PIX\)/)
  assert.doesNotMatch(tela(), /30%/)
  await digitar(campoDaEntrada(), '300000')
  await t.act(() => esperar(10))
  assert.doesNotMatch(tela(), /Mínimo de R\$ 3\.000,00/)
})

test('aberto pela lista (sem preço na prop): a porcentagem vem junto com o preço da busca', async () => {
  const t = await abrirReserva()
  assert.equal(buscarPreco.mock.calls.length, 1)
  assert.match(tela(), /Entrada: R\$ 3\.000,00 \(20%\)/)
  await digitar(campoDaEntrada(), '250000')
  await t.act(() => esperar(10))
  assert.match(tela(), /Mínimo de R\$ 3\.000,00 \(20% do preço PIX\)/)
})

test('loja com 0%: qualquer entrada passa, sem mensagem de mínimo', async () => {
  const t = await abrirReserva({ precoMinimoPix: 15000, entradaMinimaPct: 0 })
  await digitar(campoDaEntrada(), '100')
  await t.act(() => esperar(10))
  assert.match(tela(), /mín\. R\$ 0,00 \(0% do preço PIX\)/)
  assert.doesNotMatch(tela(), /Mínimo de/)
})

// Preenche tudo o que o Confirmar exige além da entrada, para a entrada ser a única coisa que o trava.
const porPlaceholder = (texto: string) => document.querySelector(`input[placeholder="${texto}"]`) as HTMLInputElement
const confirmar = () => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === 'Confirmar Reserva') as HTMLButtonElement

async function preencherTudoMenosAEntrada(t: Awaited<ReturnType<typeof abrirReserva>>) {
  await digitar(porPlaceholder('CPF ou CNPJ'), '52998224725')
  await digitar(porPlaceholder('(00) 00000-0000'), '35999990283')
  await digitar(porPlaceholder('Nome completo do cliente'), 'Cliente sintético')
  await digitar(porPlaceholder('email@exemplo.com'), 'c@teste.invalid')
  const totalDaVenda = [...document.querySelectorAll('label')].find(l => /Valor Total da Venda/.test(l.textContent ?? ''))!.parentElement!.querySelector('input') as HTMLInputElement
  await digitar(totalDaVenda, '2000000')
  const dataPrevista = [...document.querySelectorAll('label')].find(l => /Data Prevista/.test(l.textContent ?? ''))!.parentElement!.querySelector('input') as HTMLInputElement
  await digitar(dataPrevista, '2026-12-01')
  await t.act(async () => { clicar([...document.querySelectorAll('button')].find(b => /Forma de pagamento/.test(b.textContent ?? ''))); await esperar(30) })
  await t.act(async () => { clicar([...document.querySelectorAll('[role="option"]')].find(o => (o.textContent ?? '').trim() === 'PIX')); await esperar(30) })
}

const valorDoPagamento = () => document.querySelector('input[placeholder="0,00"].w-32') as HTMLInputElement

test('Confirmar fica desabilitado com a entrada abaixo do mínimo da loja e habilita no mínimo', async () => {
  const t = await abrirReserva({ precoMinimoPix: 15000, entradaMinimaPct: 20 })
  await preencherTudoMenosAEntrada(t)

  await digitar(campoDaEntrada(), '250000')
  await digitar(valorDoPagamento(), '250000')
  await t.act(() => esperar(10))
  assert.ok(confirmar().disabled, 'abaixo do mínimo')

  await digitar(campoDaEntrada(), '300000')
  await digitar(valorDoPagamento(), '300000')
  await t.act(() => esperar(10))
  assert.ok(!confirmar().disabled, 'no mínimo')
})

test('com o diálogo aberto, preço e porcentagem novos vindos da página valem na hora (Editar mudou a loja da moto)', async () => {
  const t = await abrirReserva({ precoMinimoPix: 15000, entradaMinimaPct: 30 })
  assert.match(tela(), /Entrada: R\$ 4\.500,00 \(30%\)/)
  await t.redesenhar(propsDoBotao({ precoMinimoPix: 15000, entradaMinimaPct: 20 }) as never)
  await t.act(() => esperar(10))
  assert.match(tela(), /Entrada: R\$ 3\.000,00 \(20%\)/)
  assert.doesNotMatch(tela(), /\(30%/)
  await digitar(campoDaEntrada(), '250000')
  await t.act(() => esperar(10))
  assert.match(tela(), /Mínimo de R\$ 3\.000,00 \(20% do preço PIX\)/)
  await t.redesenhar(propsDoBotao({ precoMinimoPix: 20000, entradaMinimaPct: 20 }) as never)
  await t.act(() => esperar(10))
  assert.match(tela(), /Entrada: R\$ 4\.000,00 \(20%\)/)
})

test('a dica do mínimo fica num bloco próprio entre o rótulo e o campo, não dentro do rótulo (protótipo)', async () => {
  await abrirReserva({ precoMinimoPix: 15000, entradaMinimaPct: 20 })
  const rotulo = [...document.querySelectorAll('label')].find(l => /Valor da Entrada/.test(l.textContent ?? ''))!
  const dica = [...document.querySelectorAll('p')].find(p => /mín\. R\$ 3\.000,00 \(20% do preço PIX\)/.test(espacoComum(p.textContent ?? '')))
  assert.ok(dica, 'dica em um parágrafo próprio')
  assert.equal(dica.closest('label'), null)
  assert.equal(rotulo.nextElementSibling, dica)
  assert.equal(dica.nextElementSibling?.querySelector('input') ?? dica.nextElementSibling, campoDaEntrada())
})

const RESERVA_COM_VENDEDOR_DESATIVADO = {
  valorEntrada: '3000.00', valorTotal: '15000.00', meioPagamento: 'pix', clienteNome: 'Cliente sintético', clienteCpf: '52998224725',
  clienteCelular: '35999990283', clienteEmail: 'c@teste.invalid', clienteCep: '', clienteLogradouro: '', clienteNumero: '',
  clienteComplemento: '', clienteBairro: '', clienteCidade: '', clienteEstado: '', vendedorId: 'v-desativada', vendedorNome: 'Vendedor Desativado',
}

test('reserva com vendedor desativado: o seletor mostra o nome gravado na reserva, não "Selecionar vendedor"', async () => {
  const { VenderButton } = await import('./vender-button')
  const t = await montarDialogo(VenderButton, { ...propsDoBotao({}), soReserva: false, usuarios: [{ id: 'v-ativo', nome: 'Vendedor Ativo' }], reservaAtiva: RESERVA_COM_VENDEDOR_DESATIVADO })
  montados.push(t.desmontar)
  await t.act(async () => { clicar([...document.querySelectorAll('button')].find(b => /Finalizar Venda/.test(b.textContent ?? ''))); await esperar(30) })
  assert.match(tela(), /Vendedor Desativado/)
  assert.doesNotMatch(tela(), /Selecionar vendedor/)
})
