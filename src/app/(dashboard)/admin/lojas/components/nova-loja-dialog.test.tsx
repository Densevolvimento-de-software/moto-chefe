// Diálogo Nova loja (#632, PR4, variante A do protótipo): o que cada caminho ENVIA ao criar (CNPJ da lista, CNPJ novo, CD), o que
// a chave `grupo_varios_cnpjs` esconde (Tipo e outro CNPJ) e a recusa do servidor à vista no diálogo (#404). Action, roteador e
// toast são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, botao, DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { escolher } from '@/test/eventos-dom'
import type { NovaLojaDialog as Dialogo } from './nova-loja-dialog'

type Props = Parameters<typeof Dialogo>[0]

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const criar = mock.fn(async (_f: FormData): Promise<ResultadoAction<{ geocodificado: boolean }>> => ({ ok: true, dados: { geocodificado: true } }))
const toast = { success: mock.fn(), error: mock.fn(), warning: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: { criarLojaAction: (f: FormData) => criar(f) } }),
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh: () => {} }) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const m of [criar, ...Object.values(toast)]) m.mock.resetCalls()
  criar.mock.mockImplementation(async () => ({ ok: true, dados: { geocodificado: true } }))
  for (const desmontar of montados.splice(0)) await desmontar()
})

const AURORA = { id: 'c-aur', cnpj: '00000001000100', razaoSocial: 'Aurora Motos Ltda.', lojas: 2 }
const H1 = { id: 'c-h1', cnpj: '00000002000100', razaoSocial: 'Horizonte Veículos Ltda.', lojas: 2 }
const H2 = { id: 'c-h2', cnpj: '00000003000100', razaoSocial: 'Horizonte Peças Ltda.', lojas: 1 }
const GRUPOS: Props['grupos'] = [
  { id: 'g-aurora', nome: 'Grupo Aurora', variosCnpjs: false, cnpjs: [AURORA] },
  { id: 'g-horizonte', nome: 'Grupo Horizonte', variosCnpjs: true, cnpjs: [H1, H2] },
  { id: 'g-novo', nome: 'Grupo Novo', variosCnpjs: false, cnpjs: [] },
]

async function montar(grupoIdDefault = 'g-aurora') {
  const { NovaLojaDialog } = await import('./nova-loja-dialog')
  const t = await montarDialogo(NovaLojaDialog, { grupos: GRUPOS, grupoIdDefault })
  montados.push(t.desmontar)
  await t.clique('Nova Loja')
  return t
}

const campo = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null
const escolherNoSelect = (id: string, valor: string) => {
  const select = campo<HTMLSelectElement>(id)
  assert.ok(select, `select ${id} não encontrado`)
  return escolher(select, valor)
}
const rotulosDe = (id: string) => [...campo<HTMLSelectElement>(id)!.options].map(o => o.textContent)
const enviado = () => {
  const f = criar.mock.calls[0].arguments[0]
  return { campos: Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)])), chaves: [...f.keys()] }
}
const CHAVES_DO_CNPJ_NOVO = ['cnpj', 'razaoSocial', 'enderecoSede', 'cidadeSede', 'comarcaForo', 'emailContador']

async function preencherLoja(t: Awaited<ReturnType<typeof montar>>) {
  await t.preencher('loja-nome', 'Loja Leste')
  await t.preencher('loja-cidade', 'Vila Nova')
  await t.preencher('loja-endereco', 'Rua das Flores, 45')
}

test('chave desligada: sem Tipo, CNPJ do grupo fixo e só leitura; envia o CNPJ do grupo e nenhum tipo', async () => {
  const t = await montar()
  const tela = textoDaTela()
  assert.doesNotMatch(tela, /Tipo/)
  assert.match(tela, /00\.000\.001\/0001-00 · Aurora Motos Ltda\./)
  assert.match(tela, /Este grupo usa um CNPJ só\. A loja usa ele\./)
  assert.equal(campo('loja-cnpj'), null, 'o CNPJ do grupo único não é escolha')
  assert.equal(campo('loja-tipo'), null)

  await preencherLoja(t)
  await t.preencher('loja-cep', '37550000')
  await t.clique('Criar')

  assert.equal(criar.mock.callCount(), 1)
  assert.deepEqual(enviado().campos, {
    grupoId: 'g-aurora', nome: 'Loja Leste', cidade: 'Vila Nova', endereco: 'Rua das Flores, 45', cep: '37550-000', cnpjGrupoId: 'c-aur',
  })
})

test('chave desligada: o rótulo "CNPJ da loja" dá nome ao valor fixo, que não é um campo de formulário', async () => {
  await montar()
  const rotulo = [...document.querySelectorAll('label')].find(l => l.textContent?.trim() === 'CNPJ da loja')
  assert.ok(rotulo?.id, 'rótulo sem id para o valor apontar')
  const valor = document.querySelector(`[aria-labelledby="${rotulo.id}"]`)
  assert.match(valor?.textContent ?? '', /00\.000\.001\/0001-00 · Aurora Motos Ltda\./)
})

test('chave ligada: Tipo com a ajuda e o select do CNPJ mostra o texto de cada CNPJ, não o id, com o 1º já escolhido', async () => {
  await montar('g-horizonte')
  assert.match(textoDaTela(), /Tipo/)
  assert.match(textoDaTela(), /O tipo não muda depois de criado\./)
  assert.deepEqual(rotulosDe('loja-tipo'), ['Loja', 'CD (guarda motos, sem CNPJ)'])
  assert.deepEqual(rotulosDe('loja-cnpj'), [
    '00.000.002/0001-00 · Horizonte Veículos Ltda. (2 lojas)', '00.000.003/0001-00 · Horizonte Peças Ltda. (1 loja)', 'Cadastrar novo CNPJ…',
  ])
  const select = campo<HTMLSelectElement>('loja-cnpj')!
  assert.equal(select.selectedOptions[0].textContent, '00.000.002/0001-00 · Horizonte Veículos Ltda. (2 lojas)')
  assert.doesNotMatch(select.selectedOptions[0].textContent ?? '', /c-h1/)
})

test('chave ligada, CNPJ da lista: envia o tipo loja e o CNPJ escolhido, sem os campos do CNPJ novo', async () => {
  const t = await montar('g-horizonte')
  await preencherLoja(t)
  await escolherNoSelect('loja-cnpj', 'c-h2')
  await t.clique('Criar')

  const { campos, chaves } = enviado()
  assert.deepEqual([campos.grupoId, campos.tipo, campos.cnpjGrupoId], ['g-horizonte', 'loja', 'c-h2'])
  assert.deepEqual(chaves.filter(c => CHAVES_DO_CNPJ_NOVO.includes(c)), [])
})

test('Cadastrar novo CNPJ…: abre os 6 campos, e o pedido leva os 6 e nenhum CNPJ da lista', async () => {
  const t = await montar('g-horizonte')
  assert.equal(campo('cnpj-novo-cnpj'), null, 'os campos só abrem quando se escolhe cadastrar')
  await escolherNoSelect('loja-cnpj', 'novo')
  assert.match(textoDaTela(), /Dados do CNPJ novo/)
  assert.match(textoDaTela(), /Sai no fecho do contrato \("Pouso Verde, 11\/08\/2026"\), independente da loja que vendeu\./)
  assert.match(textoDaTela(), /Para onde o sistema envia as notas deste CNPJ, quando você manda ao contador\./)

  await preencherLoja(t)
  const valores = { cnpj: '12.345.678/0001-95', razaoSocial: 'Leste Ltda.', enderecoSede: 'Av. X, 1', cidadeSede: 'Vila Nova', comarcaForo: 'Vila Nova, MG', emailContador: 'c@leste.example' }
  for (const [nome, valor] of Object.entries(valores)) await t.preencher(`cnpj-novo-${nome}`, valor)
  await t.clique('Criar')

  const { campos } = enviado()
  assert.deepEqual(Object.fromEntries(CHAVES_DO_CNPJ_NOVO.map(c => [c, campos[c]])), valores)
  assert.equal('cnpjGrupoId' in campos, false)
  assert.equal(campos.tipo, 'loja')
})

test('Cadastrar novo CNPJ… sem o número: não chama o servidor e pede para preencher', async () => {
  const t = await montar('g-horizonte')
  await preencherLoja(t)
  await escolherNoSelect('loja-cnpj', 'novo')
  await t.preencher('cnpj-novo-razaoSocial', 'Leste Ltda.')
  await t.clique('Criar')

  assert.equal(criar.mock.callCount(), 0)
  assert.deepEqual(toast.error.mock.calls.map(c => c.arguments[0]), ['Preencha todos os campos'])
})

test('CD: some o bloco do CNPJ, entra o aviso, e o pedido leva só o tipo cd, mesmo com CNPJ digitado antes', async () => {
  const t = await montar('g-horizonte')
  await escolherNoSelect('loja-cnpj', 'novo')
  await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-95')
  await escolherNoSelect('loja-tipo', 'cd')

  assert.match(textoDaTela(), /O CD guarda motos\. Não vende e não tem CNPJ\./)
  assert.equal(campo('loja-cnpj'), null)
  assert.equal(campo('cnpj-novo-cnpj'), null)

  await preencherLoja(t)
  await t.clique('Criar')

  const { campos, chaves } = enviado()
  assert.equal(campos.tipo, 'cd')
  assert.deepEqual(chaves.filter(c => c === 'cnpjGrupoId' || CHAVES_DO_CNPJ_NOVO.includes(c)), [])
})

test('trocar o grupo refaz a tela: de um grupo com a chave ligada (em CD) para um sem ela, o Tipo some e o pedido não leva tipo', async () => {
  const t = await montar('g-horizonte')
  await escolherNoSelect('loja-tipo', 'cd')
  await escolherNoSelect('loja-grupo', 'g-aurora')

  assert.equal(campo('loja-tipo'), null)
  assert.match(textoDaTela(), /00\.000\.001\/0001-00 · Aurora Motos Ltda\./)

  await preencherLoja(t)
  await t.clique('Criar')

  const { campos, chaves } = enviado()
  assert.equal(chaves.includes('tipo'), false)
  assert.deepEqual([campos.grupoId, campos.cnpjGrupoId], ['g-aurora', 'c-aur'])
})

test('trocar o grupo refaz a tela: de "Cadastrar novo CNPJ…" num grupo com a chave para um sem ela, o pedido leva o CNPJ do grupo e não o novo', async () => {
  const t = await montar('g-horizonte')
  await escolherNoSelect('loja-cnpj', 'novo')
  await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-95')
  await escolherNoSelect('loja-grupo', 'g-aurora')

  assert.equal(campo('cnpj-novo-cnpj'), null)
  await preencherLoja(t)
  await t.clique('Criar')

  const { campos, chaves } = enviado()
  assert.deepEqual([campos.grupoId, campos.cnpjGrupoId], ['g-aurora', 'c-aur'])
  assert.deepEqual(chaves.filter(c => CHAVES_DO_CNPJ_NOVO.includes(c)), [])
})

test('grupo ainda sem CNPJ: os campos do CNPJ novo vêm abertos, sem select, e o pedido os leva', async () => {
  const t = await montar('g-novo')
  assert.equal(campo('loja-cnpj'), null)
  assert.match(textoDaTela(), /Dados do CNPJ novo/)

  await preencherLoja(t)
  await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-95')
  await t.clique('Criar')

  const { campos } = enviado()
  assert.equal(campos.cnpj, '12.345.678/0001-95')
  assert.equal('cnpjGrupoId' in campos, false)
})

test('recusa do servidor: a frase aparece no diálogo, sem texto embrulhando, e o diálogo continua aberto', async () => {
  const frase = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'
  criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar('g-horizonte')
  await preencherLoja(t)
  await t.clique('Criar')

  assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
  assert.equal(dialogoAberto(), true)
  assert.equal(toast.success.mock.callCount(), 0)
  assert.equal(toast.error.mock.callCount(), 0)
})

// Depois de uma recusa, mudar o Tipo, o Grupo ou o CNPJ da loja no select tira a frase da tela (Etapa 6).
for (const [mudanca, id, valor] of [['o Tipo', 'loja-tipo', 'cd'], ['o Grupo', 'loja-grupo', 'g-aurora'], ['o CNPJ da loja', 'loja-cnpj', 'c-h2']] as const) {
  test(`recusa do servidor: mudar ${mudanca} no select tira a frase antiga da tela`, async () => {
    const frase = 'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".'
    criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
    const t = await montar('g-horizonte')
    await preencherLoja(t)
    await t.clique('Criar')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)

    await escolherNoSelect(id, valor)
    assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
  })
}

// Depois de uma recusa sobre o CNPJ novo (dígito errado), digitar no campo CNPJ tira a frase da tela.
test('recusa do servidor: digitar no campo CNPJ do CNPJ novo tira a frase antiga da tela', async () => {
  const frase = 'O CNPJ não é válido. Confira os números.'
  criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar('g-horizonte')
  await escolherNoSelect('loja-cnpj', 'novo')
  await preencherLoja(t)
  await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-00')
  await t.clique('Criar')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)

  await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-95')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
})

// No protótipo aprovado (estado 10), a recusa sobre o número do CNPJ novo deixa o campo em vermelho (aria-invalid), além da frase.
const RECUSAS_SOBRE_O_CNPJ = [
  'O CNPJ não é válido. Confira os números.',
  'Este CNPJ já está em outro grupo. Cada CNPJ fica em um grupo só.',
  'Este CNPJ já é deste grupo. Escolha ele na lista, em "CNPJ da loja".',
]
const camposEmVermelho = () => [...document.querySelectorAll('[aria-invalid="true"]')].map(c => c.id)

for (const frase of RECUSAS_SOBRE_O_CNPJ) {
  test(`recusa do servidor sobre o CNPJ novo (${frase}): só o campo CNPJ fica em vermelho, e volta ao normal junto com a frase`, async () => {
    criar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
    const t = await montar('g-horizonte')
    await escolherNoSelect('loja-cnpj', 'novo')
    await preencherLoja(t)
    await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-00')
    assert.deepEqual(camposEmVermelho(), [])
    await t.clique('Criar')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
    assert.deepEqual(camposEmVermelho(), ['cnpj-novo-cnpj'])

    await t.preencher('cnpj-novo-razaoSocial', 'Leste Ltda.')
    assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
    assert.deepEqual(camposEmVermelho(), [])
  })
}

test('recusa do servidor sobre outro assunto, com o CNPJ novo aberto: a frase fica no diálogo e o campo CNPJ não fica em vermelho', async () => {
  criar.mock.mockImplementation(async () => ({ ok: false, erro: 'Grupo não encontrado' }))
  const t = await montar('g-horizonte')
  await escolherNoSelect('loja-cnpj', 'novo')
  await preencherLoja(t)
  await t.preencher('cnpj-novo-cnpj', '12.345.678/0001-95')
  await t.clique('Criar')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Grupo não encontrado')
  assert.deepEqual(camposEmVermelho(), [])
})

test('criou: avisa, fecha o diálogo e limpa o que foi digitado', async () => {
  const t = await montar('g-horizonte')
  await preencherLoja(t)
  await t.clique('Criar')
  await esperar(DEPOIS_DA_ANIMACAO_MS)

  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Loja criada!'])
  assert.equal(dialogoAberto(), false)

  await t.clique('Nova Loja')
  assert.equal(campo<HTMLInputElement>('loja-nome')!.value, '')
})

test('enquanto salva: o Esc não fecha o diálogo e o Cancelar fica desabilitado; a resposta que chega depois cai no diálogo aberto', async () => {
  let responder: (r: ResultadoAction<{ geocodificado: boolean }>) => void = () => {}
  criar.mock.mockImplementation(() => new Promise(resolver => { responder = resolver }))
  const t = await montar('g-horizonte')
  await preencherLoja(t)
  await t.clique('Criar')

  assert.equal(botao('Cancelar')?.disabled, true)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(dialogoAberto(), true)

  await t.act(async () => { responder({ ok: false, erro: 'Grupo não encontrado' }); await esperar(50) })
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Grupo não encontrado')
  assert.equal(botao('Cancelar')?.disabled, false)
})
