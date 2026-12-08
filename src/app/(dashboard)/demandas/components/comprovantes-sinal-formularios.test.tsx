// Comprovante obrigatório do sinal nas duas telas que registram o sinal (Nova demanda com "Já recebi um sinal" e
// "Marcar sinal" da lista) e o link dos comprovantes na linha da demanda com sinal. As actions são a fronteira
// de fora; confere o que cada caminho ENVIA (FormData com um `file` por arquivo).
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { digitar, escolher } from '@/test/eventos-dom'
import { clicar, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()

const criarDemanda = mock.fn(async (_dados: unknown, _fd?: FormData) => ({ id: 'dem-nova' }))
const marcarSinal = mock.fn(async (_id: string, _sinal: unknown, _fd?: FormData) => ({ id: 'dem-1' }))
const linkComprovante = mock.fn(async (_id: string, indice: number) => `https://storage.invalid/assinado-${indice}`)
const erros: string[] = []
const mocks = [
  mock.module('../actions', { namedExports: {
    criarDemandaAction: (d: unknown, fd?: FormData) => criarDemanda(d, fd),
    marcarSinalDemandaAction: (id: string, s: unknown, fd?: FormData) => marcarSinal(id, s, fd),
    desmarcarSinalDemandaAction: async () => {},
    linkComprovanteSinalAction: (id: string, i: number) => linkComprovante(id, i),
  } }),
  mock.module('../../vendas/actions', { namedExports: { buscarClientePorCpfAction: async () => null } }),
  mock.module('@/components/use-maquininhas', { namedExports: { useMaquininhas: () => [] } }),
  mock.module('sonner', { namedExports: { toast: { success: () => {}, error: (m: string) => { erros.push(m) } } } }),
]
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  criarDemanda.mock.resetCalls(); marcarSinal.mock.resetCalls(); linkComprovante.mock.resetCalls()
  erros.length = 0
  for (const d of montados.splice(0)) await d()
})

const pdf = (nome: string) => new File([new Uint8Array(500)], nome, { type: 'application/pdf' })
const porPlaceholder = (texto: string) => document.querySelector(`input[placeholder="${texto}"]`) as HTMLInputElement
const botaoQueComeca = (texto: string) => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim().startsWith(texto)) as HTMLButtonElement

async function anexar(arquivos: File[]) {
  const { act } = await import('react')
  const input = document.querySelector('input[type="file"]') as HTMLInputElement
  assert.ok(input, 'campo de comprovante')
  Object.defineProperty(input, 'files', { value: arquivos, configurable: true })
  await act(async () => { input.dispatchEvent(new window.Event('change', { bubbles: true })) })
}

// Sinal de R$ 100,00 em PIX, cliente completo: tudo o que o confirmar exige além do comprovante.
async function preencherSinal(act: (f: () => Promise<unknown>) => Promise<void>) {
  const [valorDoSinal] = [...document.querySelectorAll('input[placeholder="0,00"]')] as HTMLInputElement[]
  await digitar(valorDoSinal, '10000')
  await act(async () => { await clicar(botaoQueComeca('Forma de pagamento')); await esperar(30) })
  await act(async () => { await clicar([...document.querySelectorAll('[role="option"]')].find(o => (o.textContent ?? '').trim() === 'PIX')); await esperar(30) })
  await digitar(document.querySelector('input[placeholder="0,00"].w-32') as HTMLInputElement, '10000')
  await digitar(porPlaceholder('CPF ou CNPJ'), '52998224725')
  await digitar(porPlaceholder('(00) 00000-0000'), '35999990283')
  await digitar(porPlaceholder('Nome completo do cliente'), 'Cliente sintético')
  await act(() => esperar(20))
}

function nomesDosArquivos(fd: FormData | undefined) {
  assert.ok(fd instanceof FormData, 'a action recebe um FormData')
  return fd.getAll('file').map(f => (f as File).name)
}

test('Marcar sinal: confirmar desabilitado sem comprovante; com 2 arquivos envia FormData com 2 `file`', async () => {
  const { MarcarSinalButton } = await import('./marcar-sinal-button')
  const t = await montarDialogo(MarcarSinalButton, { demandaId: 'dem-1', sinalRecebido: false, valorSinal: null, qtdComprovantes: 0, isAdmin: false })
  montados.push(t.desmontar)
  await t.act(async () => { await clicar(botaoQueComeca('Marcar sinal')); await esperar(30) })
  await preencherSinal(t.act)

  const confirmar = () => botaoQueComeca('Confirmar sinal')
  assert.ok(confirmar().disabled, 'sem comprovante o confirmar fica desabilitado')

  await anexar([pdf('pix.pdf')])
  await anexar([pdf('recibo.pdf')])
  await t.act(() => esperar(10))
  assert.ok(!confirmar().disabled, 'com os comprovantes habilita')

  await t.act(async () => { await clicar(confirmar()); await esperar(30) })
  assert.equal(marcarSinal.mock.calls.length, 1)
  const [id, sinal, fd] = marcarSinal.mock.calls[0].arguments
  assert.equal(id, 'dem-1')
  assert.equal((sinal as { valorSinal: number }).valorSinal, 100)
  assert.deepEqual(nomesDosArquivos(fd), ['pix.pdf', 'recibo.pdf'])
})

const PROPS_NOVA = {
  lojas: [{ id: 'loja-1', nome: 'Loja Teste' }], lojaIdFixa: 'loja-1',
  modelos: [{ id: 'mod-1', marca: 'Marca', modelo: 'X12' }], cores: ['Azul'],
}

async function montarNovaDemanda() {
  const { NovaDemandaForm } = await import('./nova-demanda-form')
  const t = await montarDialogo(NovaDemandaForm, PROPS_NOVA)
  montados.push(t.desmontar)
  const [modelo, cor] = [...document.querySelectorAll('select')] as HTMLSelectElement[]
  await escolher(modelo, 'mod-1')
  await escolher(cor, 'Azul')
  return t
}

test('Nova demanda sem sinal: registra sem comprovante e sem FormData', async () => {
  const t = await montarNovaDemanda()
  const registrar = botaoQueComeca('Registrar demanda')
  assert.ok(!registrar.disabled)
  await t.act(async () => { await clicar(registrar); await esperar(30) })
  assert.equal(criarDemanda.mock.calls.length, 1)
  assert.equal(criarDemanda.mock.calls[0].arguments[1], undefined)
})

test('Nova demanda com sinal: confirmar desabilitado sem comprovante; com 2 arquivos envia FormData com 2 `file`', async () => {
  const t = await montarNovaDemanda()
  await t.act(async () => { await clicar(document.querySelector('input[type="checkbox"]')) })
  await preencherSinal(t.act)

  const registrar = () => botaoQueComeca('Registrar demanda + recibo')
  assert.ok(registrar().disabled, 'sem comprovante o registrar fica desabilitado')

  await anexar([pdf('pix.pdf'), pdf('recibo.pdf')])
  await t.act(() => esperar(10))
  assert.ok(!registrar().disabled, 'com os comprovantes habilita')

  await t.act(async () => { await clicar(registrar()); await esperar(30) })
  assert.equal(criarDemanda.mock.calls.length, 1)
  const [dados, fd] = criarDemanda.mock.calls[0].arguments
  assert.equal((dados as { sinal: { valorSinal: number } }).sinal.valorSinal, 100)
  assert.deepEqual(nomesDosArquivos(fd), ['pix.pdf', 'recibo.pdf'])
})

async function montarLinha(qtdComprovantes: number) {
  const { MarcarSinalButton } = await import('./marcar-sinal-button')
  const t = await montarDialogo(MarcarSinalButton, { demandaId: 'dem-1', sinalRecebido: true, valorSinal: '100.00', qtdComprovantes, isAdmin: false })
  montados.push(t.desmontar)
  // Aba falsa: registra com que argumentos abriu, para onde foi depois e se fechou.
  const abas: { args: unknown[]; opener: unknown; location: { href: string }; fechada: boolean; close: () => void }[] = []
  const g = window as unknown as { open: (...a: unknown[]) => unknown }
  const antes = g.open
  g.open = (...args: unknown[]) => {
    const aba = { args, opener: window as unknown, location: { href: '' }, fechada: false, close() { aba.fechada = true } }
    abas.push(aba)
    return aba
  }
  montados.push(async () => { g.open = antes })
  return { ...t, abas }
}

test('linha com sinal e 1 comprovante: "Comprovante" abre o link assinado do índice 0', async () => {
  const t = await montarLinha(1)
  assert.match(textoDaTela(), /Recibo/)
  const link = botaoQueComeca('Comprovante')
  assert.equal((link.textContent ?? '').trim(), 'Comprovante')
  await t.act(async () => { await clicar(link); await esperar(20) })
  assert.deepEqual(linkComprovante.mock.calls.map(c => c.arguments), [['dem-1', 0]])
  assert.equal(t.abas.length, 1)
  assert.deepEqual(t.abas[0].args, ['', '_blank'], 'a aba abre vazia, no clique, antes do await')
  assert.equal(t.abas[0].location.href, 'https://storage.invalid/assinado-0', 'o link assinado vai para a aba já aberta')
  assert.equal(t.abas[0].opener, null)
  assert.equal(t.abas[0].fechada, false)
})

test('linha com 3 comprovantes: "Comprovantes (3)" mostra 1, 2, 3 e cada um abre o seu', async () => {
  const t = await montarLinha(3)
  await t.act(async () => { await clicar(botaoQueComeca('Comprovantes (3)')); await esperar(10) })
  const dois = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === '2')
  assert.ok(dois, 'link do 2º comprovante')
  await t.act(async () => { await clicar(dois); await esperar(20) })
  assert.deepEqual(linkComprovante.mock.calls.map(c => c.arguments), [['dem-1', 1]])
  assert.equal(t.abas.length, 1)
  assert.equal(t.abas[0].location.href, 'https://storage.invalid/assinado-1')
})

test('linha sem comprovante (sinal antigo): não mostra link de comprovante', async () => {
  await montarLinha(0)
  assert.match(textoDaTela(), /Recibo/)
  assert.doesNotMatch(textoDaTela(), /Comprovante/)
})

test('erro ao gerar o link fecha a aba aberta no clique e vira toast.error', async () => {
  const t = await montarLinha(1)
  linkComprovante.mock.mockImplementationOnce(async () => { throw new Error('Comprovante não encontrado') })
  await t.act(async () => { await clicar(botaoQueComeca('Comprovante')); await esperar(20) })
  assert.equal(linkComprovante.mock.calls.length, 1)
  assert.equal(t.abas.length, 1)
  assert.equal(t.abas[0].fechada, true, 'a aba pré-aberta fecha')
  assert.equal(t.abas[0].location.href, '')
  assert.deepEqual(erros, ['Comprovante não encontrado'])
})

test('Nova demanda: desmarcar "Já recebi um sinal" descarta os comprovantes escolhidos', async () => {
  const t = await montarNovaDemanda()
  const caixaDoSinal = () => document.querySelector('input[type="checkbox"]')
  await t.act(async () => { clicar(caixaDoSinal()) })
  await anexar([pdf('pix.pdf')])
  assert.ok(document.querySelector('button[aria-label="Remover pix.pdf"]'))
  await t.act(async () => { clicar(caixaDoSinal()) })
  await t.act(async () => { clicar(caixaDoSinal()) })
  assert.equal(document.querySelector('button[aria-label="Remover pix.pdf"]'), null)
})

// Leitura da foto pendente até `soltar`; quando falha, a compressão devolve o original.
function compressaoPendente() {
  const g = globalThis as Record<string, unknown>
  let soltar: (e: Error) => void = () => {}
  g.createImageBitmap = () => new Promise((_, rejeitar) => { soltar = rejeitar })
  montados.push(async () => { delete g.createImageBitmap })
  return { soltar: (e: Error) => soltar(e) }
}
const png = (nome: string) => new File([new Uint8Array(2000)], nome, { type: 'image/png' })

test('Marcar sinal: confirmar espera a compressão da foto e só então envia com ela', async () => {
  const { MarcarSinalButton } = await import('./marcar-sinal-button')
  const t = await montarDialogo(MarcarSinalButton, { demandaId: 'dem-1', sinalRecebido: false, valorSinal: null, qtdComprovantes: 0, isAdmin: false })
  montados.push(t.desmontar)
  await t.act(async () => { await clicar(botaoQueComeca('Marcar sinal')); await esperar(30) })
  await preencherSinal(t.act)
  await anexar([pdf('pix.pdf')])
  const confirmar = () => botaoQueComeca('Confirmar sinal')
  assert.ok(!confirmar().disabled)

  const c = compressaoPendente()
  await anexar([png('recibo.png')])
  assert.ok(confirmar().disabled, 'enquanto a foto comprime o confirmar fica desabilitado')
  await t.act(async () => { await clicar(confirmar()); await esperar(10) })
  assert.equal(marcarSinal.mock.calls.length, 0, 'clique durante a compressão não envia')

  await t.act(async () => { c.soltar(new Error('imagem corrompida')); await esperar(10) })
  assert.ok(!confirmar().disabled)
  await t.act(async () => { await clicar(confirmar()); await esperar(30) })
  assert.equal(marcarSinal.mock.calls.length, 1)
  assert.deepEqual(nomesDosArquivos(marcarSinal.mock.calls[0].arguments[2]), ['pix.pdf', 'recibo.png'])
})

test('Nova demanda: registrar espera a compressão; desmarcar o sinal no meio descarta a foto que chega depois', async () => {
  const t = await montarNovaDemanda()
  const caixaDoSinal = () => document.querySelector('input[type="checkbox"]')
  await t.act(async () => { await clicar(caixaDoSinal()) })
  await preencherSinal(t.act)
  await anexar([pdf('pix.pdf')])
  const registrar = () => botaoQueComeca('Registrar demanda')
  assert.ok(!registrar().disabled)

  const c = compressaoPendente()
  await anexar([png('recibo.png')])
  assert.ok(registrar().disabled, 'enquanto a foto comprime o registrar fica desabilitado')

  await t.act(async () => { await clicar(caixaDoSinal()) })
  assert.ok(!registrar().disabled, 'sem sinal, a compressão abandonada não trava o registrar')
  await t.act(async () => { c.soltar(new Error('imagem corrompida')); await esperar(10) })
  await t.act(async () => { await clicar(caixaDoSinal()) })
  assert.equal(document.querySelector('button[aria-label="Remover recibo.png"]'), null, 'a foto tardia não volta')
  assert.equal(document.querySelector('button[aria-label="Remover pix.pdf"]'), null)
})
