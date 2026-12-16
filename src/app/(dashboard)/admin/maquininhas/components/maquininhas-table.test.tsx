// Cadastro de maquininhas (#205): o Mercado Pago aparece como integração, com ou sem token do grupo;
// as operadoras de antes seguem como estavam (relatório ou manual). #633: em grupo de 2 CNPJs, a lista, o cadastro e a
// edição mostram o CNPJ; com 1 CNPJ, nada de CNPJ na tela.
import { test, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { botao, montarDialogo, clicar, esperar, textoDaTela } from '@/test/dialogo-em-tela'
import { escolher } from '@/test/eventos-dom'
import type { ResultadoAction } from '@/lib/resultado-action'

const { desmontar } = montarDom()
after(desmontar)

const OK: ResultadoAction = { ok: true, dados: undefined }
const criar = mock.fn(async (_dados: unknown): Promise<ResultadoAction> => OK)
const editar = mock.fn(async (_id: string, _dados: unknown): Promise<ResultadoAction> => OK)
const actionsMock = mock.module('../actions', {
  namedExports: {
    criarMaquininhaAction: (dados: unknown) => criar(dados),
    editarMaquininhaAction: (id: string, dados: unknown) => editar(id, dados),
    definirMaquininhaAtivaAction: async () => OK,
  },
})
const erros: string[] = []
const sonnerMock = mock.module('sonner', { namedExports: { toast: { error: (m: string) => { erros.push(m) }, success: () => {} } } })
after(() => { actionsMock.restore(); sonnerMock.restore() })

const MERCADO_PAGO = { id: 'mp', nome: 'Point loja', operadora: 'mercadopago', ativo: true, cnpjGrupoId: 'c1' }
const STONE = { id: 'st', nome: 'Stone loja', operadora: 'stone', ativo: true, cnpjGrupoId: 'c1' }
const GETNET = { id: 'gn', nome: 'GetNet loja', operadora: 'getnet', ativo: true, cnpjGrupoId: 'c1' }

const FRASE_CAIXA_COM_TOKEN = 'Importada pela integração do Mercado Pago.'
const FRASE_SEM_TOKEN = 'Cadastre o token do Mercado Pago em Grupos para importar.'
const AVISO_MANUAL = 'A conciliação desta maquininha é manual: o relatório dela não é importado.'

const linhaDa = (nome: string) => [...document.querySelectorAll('tbody tr')].find(tr => (tr.textContent ?? '').includes(nome))
// Coluna 2 da tabela é a "Conciliação".
const celulaConciliacao = (nome: string) => linhaDa(nome)!.children[2] as HTMLElement
const textoDaCelula = (nome: string) => (celulaConciliacao(nome).textContent ?? '').trim()

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const d of montados.splice(0)) await d()
  document.body.innerHTML = ''
  for (const f of [criar, editar]) { f.mock.resetCalls(); f.mock.restore() }
  erros.length = 0
})

async function abrirEdicaoDe(nome: string, act: typeof import('react').act) {
  const botaoEditar = linhaDa(nome)!.querySelector('button[title="Editar"]')
  await act(async () => { clicar(botaoEditar); await esperar(50) })
}

test('Mercado Pago com token: coluna "Integração"; caixa do Editar diz que vem pela integração', async () => {
  const { MaquininhasTable } = await import('./maquininhas-table')
  const tela = await montarDialogo(MaquininhasTable, { maquininhas: [MERCADO_PAGO], cnpjs: null, temCredencialMp: true })
  montados.push(tela.desmontar)
  assert.equal(textoDaCelula('Point loja'), 'Integração')
  await abrirEdicaoDe('Point loja', tela.act)
  assert.deepEqual([textoDaTela().includes(FRASE_CAIXA_COM_TOKEN), textoDaTela().includes(AVISO_MANUAL)], [true, false])
})

test('Mercado Pago sem token no grupo: coluna "Integração sem token" e caixa manda cadastrar o token', async () => {
  const { MaquininhasTable } = await import('./maquininhas-table')
  const tela = await montarDialogo(MaquininhasTable, { maquininhas: [MERCADO_PAGO], cnpjs: null, temCredencialMp: false })
  montados.push(tela.desmontar)
  assert.equal(textoDaCelula('Point loja'), 'Integração sem token')
  assert.equal(celulaConciliacao('Point loja').title, FRASE_SEM_TOKEN)
  await abrirEdicaoDe('Point loja', tela.act)
  assert.equal(textoDaTela().includes(FRASE_SEM_TOKEN), true)
})

test('operadoras de antes não mudam: Stone "Importa relatório"; GetNet "Manual" com o aviso (#205)', async () => {
  const { MaquininhasTable } = await import('./maquininhas-table')
  const tela = await montarDialogo(MaquininhasTable, { maquininhas: [STONE, GETNET], cnpjs: null, temCredencialMp: false })
  montados.push(tela.desmontar)
  assert.deepEqual([textoDaCelula('Stone loja'), textoDaCelula('GetNet loja')], ['Importa relatório', 'Manual'])
  assert.equal(celulaConciliacao('GetNet loja').title, AVISO_MANUAL)
})

// ─── #633: o CNPJ da maquininha, em grupo de 2 CNPJs ────────────────────────────────────────────────────────────
const CNPJS = [
  { id: 'c1', cnpj: '00.000.001/0001-00', lojas: 'Loja Centro', rotulo: '00.000.001/0001-00 (Loja Centro)' },
  { id: 'c2', cnpj: '00.000.002/0001-00', lojas: 'Loja Bairro', rotulo: '00.000.002/0001-00 (Loja Bairro)' },
]
const STONE_DO_BAIRRO = { id: 'st2', nome: 'Stone bairro', operadora: 'stone', ativo: true, cnpjGrupoId: 'c2' }
const FRASE_VARIOS = 'Este grupo tem mais de um CNPJ. Escolha o CNPJ da maquininha.'
const DICA_TRAVADO = 'Para mudar o CNPJ, desative e cadastre de novo.'
const texto = (el: Node | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
const campoCnpj = () => document.getElementById('maquininha-cnpj') as HTMLSelectElement | null
const campoOperadora = () => [...document.querySelectorAll('select')].find(s => s.querySelector('option[value="stone"]'))!

async function montar(maquininhas: object[], cnpjs: typeof CNPJS | null) {
  const { MaquininhasTable } = await import('./maquininhas-table')
  const tela = await montarDialogo(MaquininhasTable, { maquininhas, cnpjs, temCredencialMp: false } as never)
  montados.push(tela.desmontar)
  return tela
}

test('grupo de 2 CNPJs: a lista ganha a coluna CNPJ logo depois de Maquininha, com o número e as lojas embaixo', async () => {
  await montar([STONE, STONE_DO_BAIRRO], CNPJS)
  assert.deepEqual([...document.querySelectorAll('thead th')].map(texto), ['Maquininha', 'CNPJ', 'Operadora', 'Conciliação', 'Status', ''])
  const celulaCnpj = (nome: string) => linhaDa(nome)!.children[1]
  assert.deepEqual([...celulaCnpj('Stone bairro').childNodes].map(texto), ['00.000.002/0001-00', 'Loja Bairro'])
  assert.deepEqual([...celulaCnpj('Stone loja').childNodes].map(texto), ['00.000.001/0001-00', 'Loja Centro'])
})

test('grupo de 1 CNPJ: a lista e o cadastro não têm coluna nem campo de CNPJ, nem a palavra', async () => {
  const tela = await montar([STONE], null)
  assert.deepEqual([...document.querySelectorAll('thead th')].map(texto), ['Maquininha', 'Operadora', 'Conciliação', 'Status', ''])
  await tela.act(async () => { clicar(botao('Nova maquininha')); await esperar(50) })
  assert.equal(campoCnpj(), null)
  assert.equal(textoDaTela().includes('CNPJ'), false, textoDaTela())
})

test('cadastro em grupo de 2 CNPJs: o campo vem por último, sem CNPJ escolhido, e o pedido leva o CNPJ que o usuário escolheu', async () => {
  const tela = await montar([STONE], CNPJS)
  await tela.act(async () => { clicar(botao('Nova maquininha')); await esperar(50) })
  const campo = campoCnpj()!
  assert.equal(texto(document.querySelector('label[for="maquininha-cnpj"]')), 'CNPJ da maquininha')
  assert.equal(campo.value, '')
  assert.deepEqual([...campo.options].map(o => [o.value, texto(o)]), [
    ['', 'Escolha o CNPJ'], ['c1', '00.000.001/0001-00 (Loja Centro)'], ['c2', '00.000.002/0001-00 (Loja Bairro)'],
  ])
  const nome = document.querySelector('input[placeholder^="Rede Itaú"]')!
  assert.ok(nome.compareDocumentPosition(campo) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'o CNPJ vem depois do nome')
  await escolher(campoOperadora(), 'stone')
  await escolher(campo, 'c2')
  await tela.act(async () => { clicar(botao('Salvar')); await esperar(50) })
  assert.deepEqual(criar.mock.calls.map(c => c.arguments), [[{ escolha: 'stone', nome: 'Stone', cnpjGrupoId: 'c2' }]])
})

test('cadastro em grupo de 2 CNPJs sem escolher o CNPJ: o Salvar está ligado, o pedido segue sem CNPJ e a frase do servidor sai em toast', async () => {
  criar.mock.mockImplementation(async () => ({ ok: false, erro: FRASE_VARIOS }))
  const tela = await montar([STONE], CNPJS)
  await tela.act(async () => { clicar(botao('Nova maquininha')); await esperar(50) })
  await escolher(campoOperadora(), 'stone')
  assert.equal((botao('Salvar') as HTMLButtonElement).disabled, false)
  await tela.act(async () => { clicar(botao('Salvar')); await esperar(50) })
  assert.deepEqual(criar.mock.calls.map(c => c.arguments), [[{ escolha: 'stone', nome: 'Stone' }]])
  assert.deepEqual(erros, [FRASE_VARIOS])
})

test('grupo de 1 CNPJ: o pedido de cadastro leva só a operadora e o nome', async () => {
  const tela = await montar([STONE], null)
  await tela.act(async () => { clicar(botao('Nova maquininha')); await esperar(50) })
  await escolher(campoOperadora(), 'stone')
  await tela.act(async () => { clicar(botao('Salvar')); await esperar(50) })
  assert.deepEqual(criar.mock.calls.map(c => c.arguments), [[{ escolha: 'stone', nome: 'Stone' }]])
})

test('edição em grupo de 2 CNPJs: o CNPJ da maquininha aparece travado, com a dica, e o pedido de edição não leva CNPJ', async () => {
  const tela = await montar([STONE, STONE_DO_BAIRRO], CNPJS)
  await abrirEdicaoDe('Stone bairro', tela.act)
  assert.equal(campoCnpj(), null, 'sem select: o CNPJ não se escolhe de novo')
  const dialogo = texto(document.querySelector('[data-slot="dialog-content"]'))
  assert.ok(dialogo.includes('CNPJ da maquininha') && dialogo.includes('00.000.002/0001-00 (Loja Bairro)'), dialogo)
  assert.ok(dialogo.includes(DICA_TRAVADO), dialogo)
  await tela.act(async () => { clicar(botao('Salvar')); await esperar(50) })
  assert.deepEqual(editar.mock.calls.map(c => c.arguments), [['st2', { escolha: 'stone', nome: 'Stone bairro' }]])
})
