// Envio do relatório de cartão na /conciliacao (#51): aparece só para quem gere a conciliação, a mesma regra com que
// `importarRelatorio` recusa (importar-relatorio.db.test.ts). Escolhe a maquininha pelo id (#633): em grupo de 2 CNPJs
// duas maquininhas da mesma operadora se distinguem pelo CNPJ. A action e o aviso (sonner) são a fronteira de fora.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, esperar, montarDialogo } from '@/test/dialogo-em-tela'
import type { CnpjDaTela } from '@/lib/cnpj-na-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const resultado = (dados: Partial<{ importadas: number; naoPagas: number }>) =>
  ({ ok: true as const, dados: { importadas: 0, conciliadas: 0, duplicadas: 0, semCodigo: 0, incompletas: 0, naoPagas: 0, ...dados } })
const importar = mock.fn(async (_fd: FormData) => resultado({}))
const erros: string[] = []
const sucessos: string[] = []
const mocks = [
  mock.module('../actions', { namedExports: { importarRelatorioAction: (fd: FormData) => importar(fd) } }),
  mock.module('sonner', { namedExports: { toast: { error: (m: string) => { erros.push(m) }, success: (m: string) => { sucessos.push(m) } } } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  importar.mock.resetCalls()
  erros.length = 0
  sucessos.length = 0
  for (const d of montados.splice(0)) await d()
})

const STONE = { id: 'm-stone', operadora: 'stone', nome: 'Stone', cnpjGrupoId: 'c1' }
const MAQUININHAS = [STONE]
const CNPJ_CENTRO: CnpjDaTela = { id: 'c1', cnpj: '00.000.001/0001-00', lojas: 'Loja Centro', rotulo: '00.000.001/0001-00 (Loja Centro)' }
const CNPJ_BAIRRO: CnpjDaTela = { id: 'c2', cnpj: '00.000.002/0001-00', lojas: 'Loja Bairro', rotulo: '00.000.002/0001-00 (Loja Bairro)' }
const CNPJS = [CNPJ_CENTRO, CNPJ_BAIRRO]

type Props = { maquininhas: typeof MAQUININHAS; cnpjs: CnpjDaTela[] | null; podeImportar: boolean }
async function montar(props: Partial<Props> = {}) {
  const { UploadRelatorio } = await import('./upload-relatorio')
  const t = await montarDialogo(UploadRelatorio, { maquininhas: MAQUININHAS, cnpjs: null, podeImportar: true, ...props })
  montados.push(t.desmontar)
  return t
}

// Booleanos, não elementos: o diff do assert com um elemento do JSDOM leva mais de um minuto para imprimir.
const temImportar = () => [...document.querySelectorAll('button')].some(b => (b.textContent ?? '').trim() === 'Importar')
const temArquivo = () => document.querySelector('input[type="file"]') !== null
const texto = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
const gatilho = () => document.querySelector('[data-slot="select-trigger"]')
// O gatilho traz a seta do select depois do texto.
const escolhida = () => texto(gatilho()).replace('▼', '').trim()
const opcoes = () => [...document.querySelectorAll('[role="option"]')].map(texto)

type Tela = Awaited<ReturnType<typeof montar>>
const abrirLista = (t: Tela) => t.act(async () => { clicar(gatilho()); await esperar(30) })
// O item do base-ui só aceita o clique que começou nele: o pressionar vem antes, como no navegador.
const escolherOpcao = (t: Tela, rotulo: string) => t.act(async () => {
  const opcao = [...document.querySelectorAll('[role="option"]')].find(o => texto(o) === rotulo)
  assert.ok(opcao, `opção ${rotulo} não encontrada`)
  opcao.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
  clicar(opcao)
  await esperar(30)
})
const enviarArquivo = (t: Tela) => t.act(async () => {
  const campo = document.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(campo, 'files', { value: [new File(['x'], 'relatorio.csv')], configurable: true })
  document.querySelector('form')!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }))
  await esperar(30)
})

test('quem gere a conciliação vê o envio com o Importar; quem não gere não vê nada', async () => {
  const comGestao = await montar()
  assert.deepEqual([temImportar(), temArquivo()], [true, true])
  await comGestao.desmontar()

  await montar({ podeImportar: false })
  assert.deepEqual([temImportar(), temArquivo()], [false, false])
})

test('Mercado Pago não aparece em "Conciliação manual": vem pela integração, não por relatório (#205)', async () => {
  const doGrupo = [STONE, { ...STONE, id: 'm-mp', operadora: 'mercadopago', nome: 'Point loja' }, { ...STONE, id: 'm-getnet', operadora: 'getnet', nome: 'GetNet' }]
  await montar({ maquininhas: doGrupo })
  const aviso = [...document.querySelectorAll('p')].find(p => (p.textContent ?? '').includes('Conciliação manual'))?.textContent ?? ''
  assert.deepEqual([aviso.includes('GetNet'), aviso.includes('Mercado Pago')], [true, false])
})

test('grupo de 2 CNPJs: duas Stone de CNPJs diferentes são duas opções, cada uma com o CNPJ e as lojas, e nenhuma vem escolhida', async () => {
  const t = await montar({ maquininhas: [STONE, { ...STONE, id: 'm-stone-bairro', cnpjGrupoId: 'c2' }], cnpjs: CNPJS })
  assert.equal(escolhida(), 'Escolha a maquininha')
  await abrirLista(t)
  assert.deepEqual(opcoes(), ['Stone · 00.000.001/0001-00 (Loja Centro)', 'Stone · 00.000.002/0001-00 (Loja Bairro)'])
})

test('grupo de 1 CNPJ: a primeira maquininha já vem escolhida e as opções levam só o nome, sem CNPJ', async () => {
  const t = await montar({ maquininhas: [{ ...STONE, id: 'm-rede', operadora: 'rede', nome: 'Rede' }, STONE] })
  assert.equal(escolhida(), 'Rede')
  await abrirLista(t)
  assert.deepEqual(opcoes(), ['Rede', 'Stone'])
})

test('o envio leva o id da maquininha escolhida, a segunda das duas Stone, e não o código da operadora', async () => {
  const t = await montar({ maquininhas: [STONE, { ...STONE, id: 'm-stone-bairro', cnpjGrupoId: 'c2' }], cnpjs: CNPJS })
  await abrirLista(t)
  await escolherOpcao(t, 'Stone · 00.000.002/0001-00 (Loja Bairro)')
  assert.equal(escolhida(), 'Stone · 00.000.002/0001-00 (Loja Bairro)')

  await enviarArquivo(t)

  assert.equal(importar.mock.callCount(), 1)
  const enviado = importar.mock.calls[0].arguments[0]
  assert.deepEqual([enviado.get('maquininhaId'), enviado.get('operadora')], ['m-stone-bairro', null])
})

test('grupo de 2 CNPJs, arquivo escolhido e nenhuma maquininha: o Importar avisa "Escolha a maquininha." e não envia', async () => {
  const t = await montar({ maquininhas: [STONE, { ...STONE, id: 'm-stone-bairro', cnpjGrupoId: 'c2' }], cnpjs: CNPJS })

  await enviarArquivo(t)

  assert.deepEqual([erros, importar.mock.callCount()], [['Escolha a maquininha.'], 0])
})

test('"Conciliação manual" cita o CNPJ de cada maquininha só em grupo de 2 CNPJs', async () => {
  const manual = { ...STONE, id: 'm-getnet', operadora: 'getnet', nome: 'GetNet', cnpjGrupoId: 'c2' }
  const aviso = (): string => texto([...document.querySelectorAll('p')].find(p => (p.textContent ?? '').includes('Conciliação manual')))

  const umCnpj = await montar({ maquininhas: [STONE, manual] })
  assert.equal(aviso(), 'Conciliação manual (o relatório não é importado): GetNet.')
  await umCnpj.desmontar()

  await montar({ maquininhas: [STONE, manual], cnpjs: CNPJS })
  assert.equal(aviso(), 'Conciliação manual (o relatório não é importado): GetNet · 00.000.002/0001-00 (Loja Bairro).')
})

test('vendas da Rede ainda não pagas: o aviso diz quantas ficaram de fora, no singular e no plural', async () => {
  const t = await montar()
  importar.mock.mockImplementationOnce(async () => resultado({ naoPagas: 1 }))
  await enviarArquivo(t)
  importar.mock.mockImplementationOnce(async () => resultado({ naoPagas: 2 }))
  await enviarArquivo(t)

  assert.deepEqual(sucessos, [
    '0 importadas · 1 venda ainda não paga pela Rede ficou de fora',
    '0 importadas · 2 vendas ainda não pagas pela Rede ficaram de fora',
  ])
})

test('sem vendas não pagas, o aviso de importação não cita a Rede', async () => {
  const t = await montar()
  await enviarArquivo(t)
  assert.deepEqual(sucessos, ['0 importadas'])
})
