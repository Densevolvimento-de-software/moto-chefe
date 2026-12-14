// Botão de vincular da /conciliacao (#129): o que vincular e desvincular enviam e o que a tela mostra
// quando a action recusa. As actions e o toast são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, clicar, dialogoAberto, esperar, montarDialogo, DEPOIS_DA_ANIMACAO_MS } from '@/test/dialogo-em-tela'
import { digitar } from '@/test/eventos-dom'
import type { AlvoConciliacao } from '@/lib/conciliacao-alvo'
import type { ResultadoAction } from '@/lib/resultado-action'
import { COMPLETA_FORCADA_PEDIR_A_GESTOR } from '@/lib/conciliacao-status'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const item = (id: string, tipo: string, numero: number) =>
  ({ id, tipo, numero, dataVenda: '2026-11-12T12:00:00Z', clienteNome: 'Cliente Exemplo', valor: '1000.00', formaPagamento: 'cartao_credito', pagamentos: [] })
const SUGESTOES = [item('venda-1', 'moto', 321), item('peca-1', 'peca', 654), item('os-1', 'os', 987)]
const OK: ResultadoAction = { ok: true, dados: undefined }
const vincular = mock.fn(async (_id: string, _alvo: AlvoConciliacao): Promise<ResultadoAction> => OK)
const desvincular = mock.fn(async (_id: string): Promise<ResultadoAction> => OK)
const buscarManual = mock.fn(async (_texto: string, _conciliacaoId?: string): Promise<typeof SUGESTOES> => [])
let listaDaBusca = SUGESTOES
const actionsMock = mock.module('../actions', { namedExports: {
  buscarVendasParaVincular: async () => listaDaBusca,
  buscarVendaManual: (texto: string, conciliacaoId?: string) => buscarManual(texto, conciliacaoId),
  vincularVendaAction: (c: string, a: AlvoConciliacao) => vincular(c, a),
  desvincularVendaAction: (c: string) => desvincular(c),
} })
const erros: string[] = []
const sucessos: string[] = []
const sonnerMock = mock.module('sonner', { namedExports: { toast: {
  error: (m: string) => { erros.push(m) },
  success: (m: string) => { sucessos.push(m) },
} } })
after(() => { actionsMock.restore(); sonnerMock.restore() })

const desmontagens: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const f of [vincular, desvincular, buscarManual]) { f.mock.resetCalls(); f.mock.restore() }
  listaDaBusca = SUGESTOES
  erros.length = 0
  sucessos.length = 0
  for (const desmontar of desmontagens.splice(0)) await desmontar()
})

/** `cnpj`: o CNPJ da linha, que a tela só manda em grupo de 2 CNPJs (#633). */
async function montar(vinculada = false, tipoLinha?: string, cnpj?: string) {
  const { VincularVendaButton } = await import('./vincular-venda-button')
  const props = {
    conciliacaoId: 'conc-1', dataRef: '2026-11-12', valorRef: 1000,
    ...(tipoLinha ? { tipoLinha } : {}),
    ...(cnpj ? { cnpj } : {}),
    ...(vinculada ? { vendaVinculada: { id: 'venda-1', numero: 321, clienteNome: 'Cliente Exemplo', valor: '1000.00' }, tipoVinculado: 'moto' as const } : {}),
  }
  const tela = await montarDialogo(VincularVendaButton, props)
  desmontagens.push(tela.desmontar)
  const tocar = (el: Element | undefined) => tela.act(async () => { clicar(el); await esperar(50) })
  return { tocar, act: tela.act }
}

const itemDaLista = (texto: string) => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes(texto))

test('vincular recusado mostra a frase da action e o diálogo fica aberto', async () => {
  const { tocar } = await montar()
  await tocar(botao('Vincular'))
  vincular.mock.mockImplementation(async () => ({ ok: false, erro: 'Venda não encontrada' }))
  await tocar(itemDaLista('Venda #321'))
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.deepEqual(erros, ['Venda não encontrada'])
  assert.deepEqual(sucessos, [])
  assert.equal(dialogoAberto(), true)
})

test('guarda: vincular envia a linha e o alvo com o tipo do item (moto, peça, OS); o sucesso fecha o diálogo', async () => {
  for (const [texto, alvo] of [['Venda #321', { tipo: 'moto', id: 'venda-1' }], ['Venda #654', { tipo: 'peca', id: 'peca-1' }], ['OS #987', { tipo: 'os', id: 'os-1' }]] as const) {
    vincular.mock.resetCalls()
    sucessos.length = 0
    const { tocar } = await montar()
    await tocar(botao('Vincular'))
    await tocar(itemDaLista(texto))
    await esperar(DEPOIS_DA_ANIMACAO_MS)
    assert.deepEqual(vincular.mock.calls.map(c => c.arguments), [['conc-1', alvo]], texto)
    assert.deepEqual(sucessos, ['Venda vinculada'], texto)
    assert.equal(dialogoAberto(), false, texto)
    for (const desmontar of desmontagens.splice(0)) await desmontar()
  }
})

test('desvincular recusado mostra a frase da action, não "Vínculo removido"', async () => {
  const { tocar } = await montar(true)
  desvincular.mock.mockImplementation(async () => ({ ok: false, erro: 'Conciliação não encontrada' }))
  await tocar(document.querySelector('button[title="Desvincular"]') ?? undefined)
  assert.deepEqual(erros, ['Conciliação não encontrada'])
  assert.deepEqual(sucessos, [])
})

test('guarda: desvincular envia a linha e avisa o sucesso', async () => {
  const { tocar } = await montar(true)
  await tocar(document.querySelector('button[title="Desvincular"]') ?? undefined)
  assert.deepEqual(desvincular.mock.calls.map(c => c.arguments), [['conc-1']])
  assert.deepEqual(sucessos, ['Vínculo removido'])
})

// #220 (guarda da tela): quem não força recebe a frase de pedir ao gestor e a confirmação de desfazer não abre.
// A frase vem do servidor; a tela só não abre o diálogo quando ela não é a de desfazer.
test('guarda (#220): desvincular que completa forçada, sem poder forçar, mostra a frase de pedir ao gestor e não abre o diálogo', async () => {
  const { tocar } = await montar(true)
  desvincular.mock.mockImplementation(async () => ({ ok: false, erro: COMPLETA_FORCADA_PEDIR_A_GESTOR }))
  await tocar(document.querySelector('button[title="Desvincular"]') ?? undefined)
  assert.deepEqual(erros, [COMPLETA_FORCADA_PEDIR_A_GESTOR])
  assert.equal(dialogoAberto(), false)
})

// #307 (protótipo P7, variante C): a linha de saldo MP mostra o aviso antes da lista, e sem venda diz que a linha segue pendente.
const AVISO_SALDO = 'O saldo do Mercado Pago só liga a venda com PIX. Venda com o mesmo valor não é ligada sozinha.'
const VAZIO_SALDO = 'Nenhuma venda com PIX para este valor e data. A linha de saldo segue pendente até ter uma venda com PIX.'
const texto = () => document.body.textContent ?? ''

test('#307 saldo MP: o aviso aparece antes da lista de vendas e a linha se mostra como saldo', async () => {
  const { tocar } = await montar(false, 'saldo_mp')
  await tocar(botao('Vincular'))
  assert.equal(texto().includes(AVISO_SALDO), true)
  const valor = (1000).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
  assert.equal(texto().includes(`Saldo Mercado Pago, ${valor}, 12/11/2026`), true)
  assert.ok(texto().indexOf(AVISO_SALDO) < texto().indexOf('Venda #321'))
})

test('guarda (#307): a linha pix não mostra o aviso do saldo', async () => {
  const { tocar } = await montar(false, 'pix')
  await tocar(botao('Vincular'))
  assert.equal(texto().includes(AVISO_SALDO), false)
})

test('#307 saldo MP sem venda: o texto diz que a linha segue pendente', async () => {
  listaDaBusca = []
  const { tocar } = await montar(false, 'saldo_mp')
  await tocar(botao('Vincular'))
  assert.equal(texto().includes(VAZIO_SALDO), true)
})

test('guarda (#307): vincular pela linha de saldo envia o mesmo que pela linha pix', async () => {
  const { tocar } = await montar(false, 'saldo_mp')
  await tocar(botao('Vincular'))
  await tocar(itemDaLista('Venda #321'))
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.deepEqual(vincular.mock.calls.map(c => c.arguments), [['conc-1', { tipo: 'moto', id: 'venda-1' }]])
})

// #633: em grupo de 2 CNPJs só as vendas das lojas do CNPJ da linha entram, e o diálogo diz isso; com 1 CNPJ não há CNPJ na tela.
const CNPJ_DA_LINHA = '00.000.001/0001-00'
const VAZIO_CARTAO = 'Nenhuma venda com cartão no valor exato encontrada.'
const VAZIO_CARTAO_DO_CNPJ = 'Nenhuma venda desse CNPJ com cartão no valor exato encontrada.'
const VAZIO_PIX = 'Nenhuma venda com PIX no valor exato encontrada.'
const cabecalho = () => document.querySelector('[data-slot="dialog-header"]')?.textContent ?? ''

test('grupo de 2 CNPJs: o cabeçalho do diálogo diz de que CNPJ são as vendas, na linha de cartão, na pix e na de saldo', async () => {
  for (const tipoLinha of [undefined, 'pix', 'saldo_mp']) {
    const { tocar } = await montar(false, tipoLinha, CNPJ_DA_LINHA)
    await tocar(botao('Vincular'))
    assert.ok(cabecalho().includes(`Vendas das lojas do CNPJ ${CNPJ_DA_LINHA}`), `${tipoLinha}: ${cabecalho()}`)
    for (const desmontar of desmontagens.splice(0)) await desmontar()
  }
})

test('grupo de 1 CNPJ: o diálogo não cita CNPJ e o vazio da linha de cartão é o de hoje', async () => {
  listaDaBusca = []
  const { tocar } = await montar()
  await tocar(botao('Vincular'))
  assert.equal(texto().includes('CNPJ'), false, texto())
  assert.equal(texto().includes(VAZIO_CARTAO), true, texto())
})

test('grupo de 2 CNPJs sem venda no valor: a linha de cartão diz "desse CNPJ"; a pix e a de saldo seguem com o texto de hoje', async () => {
  listaDaBusca = []
  const vazios = new Map<string | undefined, string>([[undefined, VAZIO_CARTAO_DO_CNPJ], ['pix', VAZIO_PIX], ['saldo_mp', VAZIO_SALDO]])
  for (const [tipoLinha, vazio] of vazios) {
    const { tocar } = await montar(false, tipoLinha, CNPJ_DA_LINHA)
    await tocar(botao('Vincular'))
    assert.equal(texto().includes(vazio), true, `${tipoLinha}: ${texto()}`)
    for (const desmontar of desmontagens.splice(0)) await desmontar()
  }
  assert.equal(texto().includes(VAZIO_CARTAO), false, 'a frase sem CNPJ não aparece com 2 CNPJs')
})

test('a busca manual manda o texto e a linha ao servidor, que limita ao CNPJ dela; sem resultado o texto é o de sempre, com 1 ou 2 CNPJs', async () => {
  for (const cnpj of [undefined, CNPJ_DA_LINHA]) {
    buscarManual.mock.resetCalls()
    const { tocar, act } = await montar(false, undefined, cnpj)
    await tocar(botao('Vincular'))
    await digitar(document.querySelector<HTMLInputElement>('input[placeholder="Nº da venda ou nome do cliente"]')!, 'MARIA')
    await act(async () => {
      document.querySelector('input[placeholder="Nº da venda ou nome do cliente"]')!.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await esperar(30)
    })
    assert.deepEqual(buscarManual.mock.calls.map(c => c.arguments), [['MARIA', 'conc-1']], String(cnpj))
    assert.equal(texto().includes('Nenhuma venda encontrada.'), true, String(cnpj))
    for (const desmontar of desmontagens.splice(0)) await desmontar()
  }
})
