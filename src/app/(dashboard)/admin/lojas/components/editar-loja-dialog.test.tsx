// Diálogo Editar loja (#632, PR4, variante A do protótipo): a troca do CNPJ da loja num select (só chave ligada, só loja, grupo com
// mais de um CNPJ), o que o Salvar chama em cada caminho e a recusa do servidor à vista no diálogo (#404). Actions, roteador e
// toast são a fronteira de fora; o resto roda de verdade.
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { montarDom } from '@/test/montar-dom'
import { apertarEscape, botao, DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'
import { escolher } from '@/test/eventos-dom'
import type { EditarLojaDialog as Dialogo } from './editar-loja-dialog'

type Props = Parameters<typeof Dialogo>[0]

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const chamadas: string[] = []
const editar = mock.fn(async (_id: string, _f: FormData): Promise<ResultadoAction<{ geocodificado: boolean }>> => ({ ok: true, dados: { geocodificado: true } }))
const trocar = mock.fn(async (_lojaId: string, _cnpjId: string): Promise<ResultadoAction> => ({ ok: true, dados: undefined }))
const refresh = mock.fn()
const toast = { success: mock.fn(), error: mock.fn(), warning: mock.fn() }
const mocks = [
  mock.module('../actions', { namedExports: {
    editarLojaAction: (id: string, f: FormData) => { chamadas.push('editar'); return editar(id, f) },
    trocarCnpjDaLojaAction: (lojaId: string, cnpjId: string) => { chamadas.push('trocar'); return trocar(lojaId, cnpjId) },
  } }),
  mock.module('next/navigation', { namedExports: { useRouter: () => ({ refresh }) } }),
  mock.module('sonner', { namedExports: { toast } }),
]
after(() => { for (const m of mocks) m.restore() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  chamadas.length = 0
  for (const m of [editar, trocar, refresh, ...Object.values(toast)]) m.mock.resetCalls()
  editar.mock.mockImplementation(async () => ({ ok: true, dados: { geocodificado: true } }))
  trocar.mock.mockImplementation(async () => ({ ok: true, dados: undefined }))
  for (const desmontar of montados.splice(0)) await desmontar()
})

const H1 = { id: 'c-h1', cnpj: '00000002000100', razaoSocial: 'Horizonte Veículos Ltda.', lojas: 2 }
const H2 = { id: 'c-h2', cnpj: '00000003000100', razaoSocial: 'Horizonte Peças Ltda.', lojas: 1 }
const LOJA: Props['loja'] = {
  id: 'loja-1', nome: 'Loja Centro', cidade: 'Pouso Verde', endereco: 'Rua Principal, 1', cep: '37550000',
  fabricaEmail: null, temFabricaSenha: false, cnpjGrupoId: 'c-h1',
}

async function montar(props: Partial<Props> = {}) {
  const { EditarLojaDialog } = await import('./editar-loja-dialog')
  const t = await montarDialogo(EditarLojaDialog, { loja: LOJA, cnpjs: [H1, H2], ...props })
  montados.push(t.desmontar)
  await t.clique('Editar')
  return t
}

const select = () => document.getElementById('loja-cnpj') as HTMLSelectElement | null
const trocarPara = (valor: string) => {
  assert.ok(select(), 'select do CNPJ da loja não encontrado')
  return escolher(select()!, valor)
}
const AVISO = 'Trocar o CNPJ serve para corrigir o cadastro da loja. As motos já compradas continuam com o CNPJ de entrada que tinham.'

test('grupo com mais de um CNPJ: o select mostra o texto de cada CNPJ, não o id, com o da loja escolhido, e o aviso das motos', async () => {
  await montar()
  assert.ok(select(), 'select do CNPJ da loja não encontrado')
  assert.deepEqual([...select()!.options].map(o => o.textContent), [
    '00.000.002/0001-00 · Horizonte Veículos Ltda. (2 lojas)', '00.000.003/0001-00 · Horizonte Peças Ltda. (1 loja)',
  ])
  assert.equal(select()!.selectedOptions[0].textContent, '00.000.002/0001-00 · Horizonte Veículos Ltda. (2 lojas)')
  assert.doesNotMatch(select()!.selectedOptions[0].textContent ?? '', /c-h1/)
  assert.match(textoDaTela(), new RegExp(AVISO))
})

test('trocou o CNPJ: o Salvar edita a loja e depois troca o CNPJ, com o id da loja e o CNPJ novo', async () => {
  const t = await montar()
  await t.preencher('loja-nome', 'Loja Centro 2')
  await trocarPara('c-h2')
  await t.clique('Salvar')

  assert.deepEqual(chamadas, ['editar', 'trocar'])
  assert.equal(editar.mock.calls[0].arguments[0], 'loja-1')
  assert.equal(editar.mock.calls[0].arguments[1].get('nome'), 'Loja Centro 2')
  assert.deepEqual(trocar.mock.calls[0].arguments, ['loja-1', 'c-h2'])
  assert.deepEqual(toast.success.mock.calls.map(c => c.arguments[0]), ['Loja atualizada!'])
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.equal(dialogoAberto(), false)
})

test('sem trocar o CNPJ: só edita a loja', async () => {
  const t = await montar()
  await t.clique('Salvar')

  assert.deepEqual(chamadas, ['editar'])
})

test('loja de CD ou de grupo sem a chave (sem CNPJs na tela): nem select nem aviso, e o Salvar só edita', async () => {
  const t = await montar({ cnpjs: undefined })
  assert.equal(select(), null)
  assert.doesNotMatch(textoDaTela(), /Trocar o CNPJ serve/)
  await t.clique('Salvar')

  assert.deepEqual(chamadas, ['editar'])
})

test('grupo de um CNPJ só, mesmo com a chave: não há para onde trocar, sem select', async () => {
  await montar({ cnpjs: [H1] })
  assert.equal(select(), null)
})

test('recusa da troca: a frase aparece no diálogo, que segue aberto; a edição já gravada atualiza a lista', async () => {
  const frase = 'CNPJ não encontrado neste grupo.'
  trocar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar()
  await trocarPara('c-h2')
  await t.clique('Salvar')

  assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
  assert.equal(dialogoAberto(), true)
  assert.equal(refresh.mock.callCount(), 1)
  assert.equal(toast.success.mock.callCount(), 0)
  assert.equal(toast.error.mock.callCount(), 0)
})

test('recusa da troca: mudar o CNPJ no select tira a frase antiga da tela', async () => {
  const frase = 'CNPJ não encontrado neste grupo.'
  trocar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar()
  await trocarPara('c-h2')
  await t.clique('Salvar')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)

  await trocarPara('c-h1')
  assert.equal(document.querySelector('[role="alert"]')?.textContent, undefined)
})

test('recusa da edição: a frase aparece no diálogo e a troca não é chamada', async () => {
  const frase = 'Acesso restrito ao Admin Geral'
  editar.mock.mockImplementation(async () => ({ ok: false, erro: frase }))
  const t = await montar()
  await trocarPara('c-h2')
  await t.clique('Salvar')

  assert.equal(document.querySelector('[role="alert"]')?.textContent, frase)
  assert.deepEqual(chamadas, ['editar'])
  assert.equal(dialogoAberto(), true)
})

test('enquanto salva a edição: o Esc não fecha o diálogo e o Cancelar fica desabilitado; a resposta que chega depois cai no diálogo aberto', async () => {
  let responder: (r: ResultadoAction<{ geocodificado: boolean }>) => void = () => {}
  editar.mock.mockImplementation(() => new Promise(resolver => { responder = resolver }))
  const t = await montar()
  await t.clique('Salvar')

  assert.equal(botao('Cancelar')?.disabled, true)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(dialogoAberto(), true)

  await t.act(async () => { responder({ ok: false, erro: 'Acesso restrito ao Admin Geral' }); await esperar(50) })
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'Acesso restrito ao Admin Geral')
  assert.equal(botao('Cancelar')?.disabled, false)
})

test('enquanto a troca do CNPJ roda, com a edição já gravada: o Esc não fecha o diálogo e o Cancelar fica desabilitado', async () => {
  let responder: (r: ResultadoAction) => void = () => {}
  trocar.mock.mockImplementation(() => new Promise(resolver => { responder = resolver }))
  const t = await montar()
  await trocarPara('c-h2')
  await t.clique('Salvar')
  assert.deepEqual(chamadas, ['editar', 'trocar'])

  assert.equal(botao('Cancelar')?.disabled, true)
  await t.act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.equal(dialogoAberto(), true)

  await t.act(async () => { responder({ ok: false, erro: 'CNPJ não encontrado neste grupo.' }); await esperar(50) })
  assert.equal(document.querySelector('[role="alert"]')?.textContent, 'CNPJ não encontrado neste grupo.')
  assert.equal(botao('Cancelar')?.disabled, false)
})

const campoDoRotulo = (texto: string) => {
  const rotulo = [...document.querySelectorAll('label')].find(l => l.textContent?.trim() === texto)
  assert.ok(rotulo, `rótulo ${texto} não encontrado`)
  return rotulo.control as HTMLInputElement | null
}

test('portal da fábrica: o rótulo de E-mail e o de Senha estão ligados aos campos deles', async () => {
  await montar()
  assert.equal(campoDoRotulo('E-mail')?.type, 'text')
  assert.equal(campoDoRotulo('Senha')?.type, 'password')
})
