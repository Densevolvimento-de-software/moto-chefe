// Tela das funções que já saíram do código (#365): o bloco só existe com sobra, Excluir pede confirmação com o efeito,
// trava enquanto envia, erro com o motivo e a linha excluída some quando a página manda as props novas.
// A action é a fronteira de fora (mock); o resto roda.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import { apertarEscape, DEPOIS_DA_ANIMACAO_MS, esperar } from '@/test/dialogo-em-tela'
import type { SobraDaTela } from '@/lib/liberacao-gradual-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados?: unknown } | { ok: false; erro: string }
let resposta: () => Promise<Resposta> = async () => ({ ok: true })
const excluir = mock.fn(async (_entrada: unknown): Promise<Resposta> => resposta())
mock.module('../actions', { namedExports: { excluirSobraAction: (e: unknown) => excluir(e) } })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  excluir.mock.resetCalls()
  resposta = async () => ({ ok: true })
  for (const desmontar of montados.splice(0)) await desmontar()
})

const SOBRAS: SobraDaTela[] = [
  { chave: 'checklist_revisao', nome: 'Checklist revisao' },
  { chave: 'simulador_parcelas_v1', nome: 'Simulador parcelas v1' },
]

async function montar(sobras: SobraDaTela[] = SOBRAS) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { SobrasDaLiberacao } = await import('./sobras-da-liberacao')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(SobrasDaLiberacao, { sobras })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return {
    clique: async (el: Element | null | undefined) => { await clicar(el); await act(() => esperar(30)) },
    depois: () => act(() => esperar(DEPOIS_DA_ANIMACAO_MS)),
    // O que o revalidatePath faz depois de excluir: a página manda a lista sem a linha.
    novasProps: (novas: SobraDaTela[]) => act(async () => { root.render(createElement(SobrasDaLiberacao, { sobras: novas })) }),
  }
}

const texto = () => document.body.textContent ?? ''
const botoesExcluir = () => [...document.querySelectorAll('section li button')]
const dialogo = () => document.querySelector('[data-slot="dialog-content"]')
const botaoDoDialogo = (rotulo: string) =>
  [...(dialogo()?.querySelectorAll('button') ?? [])].find(b => (b.textContent ?? '').trim().startsWith(rotulo))
const faixaDeErro = () => document.querySelector('[role="alert"] p')?.textContent
const aviso = () => document.querySelector('[role="status"]')?.textContent

test('sem sobra não há bloco', async () => {
  await montar([])
  assert.equal(document.querySelector('section'), null)
  assert.doesNotMatch(texto(), /saíram/)
})

test('bloco com sobras: nome legível, identificador e um botão Excluir por linha', async () => {
  await montar()
  assert.match(texto(), /Funções que já saíram daqui/)
  assert.match(texto(), /Excluir limpa esta lista e não muda nada para as lojas/)
  assert.equal(botoesExcluir().length, 2)
  const linhas = [...document.querySelectorAll('section li')].map(l => l.textContent)
  assert.ok(linhas[0]?.includes('Checklist revisao') && linhas[0].includes('checklist_revisao'))
  assert.doesNotMatch(document.querySelector('section')!.textContent!.replace(/checklist_revisao|simulador_parcelas_v1/g, ''), /chave|órfã|escolhidos/i)
})

test('Excluir abre a confirmação com o efeito, e Cancelar fecha sem chamar a action', async () => {
  const t = await montar()
  await t.clique(botoesExcluir()[0])
  assert.match(dialogo()?.textContent ?? '', /Excluir Checklist revisao\?/)
  assert.match(dialogo()?.textContent ?? '', /Nada muda para as lojas\. Ela só sai desta lista e não volta\./)
  await t.clique(botaoDoDialogo('Cancelar'))
  await t.depois()
  assert.equal(dialogo(), null)
  assert.equal(excluir.mock.callCount(), 0)
})

test('confirmar envia só a chave da linha clicada, fecha a janela e avisa que foi excluída', async () => {
  const t = await montar()
  await t.clique(botoesExcluir()[1])
  await t.clique(botaoDoDialogo('Excluir'))
  await t.depois()
  assert.deepEqual(excluir.mock.calls.map(c => c.arguments[0]), [{ chave: 'simulador_parcelas_v1' }])
  assert.equal(dialogo(), null)
  assert.equal(aviso(), 'Simulador parcelas v1 excluída da lista.')
})

test('com a props nova a linha excluída some, a outra fica, e o aviso continua', async () => {
  const t = await montar()
  await t.clique(botoesExcluir()[0])
  await t.clique(botaoDoDialogo('Excluir'))
  await t.depois()
  await t.novasProps([SOBRAS[1]])
  assert.equal(botoesExcluir().length, 1)
  assert.doesNotMatch(document.querySelector('section')!.textContent ?? '', /Checklist revisao/)
  assert.match(texto(), /Simulador parcelas v1/)
  assert.equal(aviso(), 'Checklist revisao excluída da lista.')
})

test('excluir a última sobra: o bloco some e o aviso fica na tela', async () => {
  const t = await montar([SOBRAS[0]])
  await t.clique(botoesExcluir()[0])
  await t.clique(botaoDoDialogo('Excluir'))
  await t.depois()
  await t.novasProps([])
  assert.equal(document.querySelector('section'), null)
  assert.equal(aviso(), 'Checklist revisao excluída da lista.')
})

test('enquanto envia: os botões ficam desabilitados, Escape não fecha e só uma chamada sai', async () => {
  let liberar: (r: Resposta) => void = () => {}
  resposta = () => new Promise<Resposta>(r => { liberar = r })
  const t = await montar()
  await t.clique(botoesExcluir()[0])
  await t.clique(botaoDoDialogo('Excluir'))
  assert.equal((botaoDoDialogo('Excluindo') as HTMLButtonElement).disabled, true)
  assert.equal((botaoDoDialogo('Cancelar') as HTMLButtonElement).disabled, true)
  assert.ok(botoesExcluir().every(b => (b as HTMLButtonElement).disabled), 'os Excluir da lista também travam')
  await apertarEscape()
  await t.depois()
  assert.notEqual(dialogo(), null)
  await t.clique(botaoDoDialogo('Excluindo'))
  assert.equal(excluir.mock.callCount(), 1)
  const { act } = await import('react')
  await act(async () => { liberar({ ok: true }) })
})

test('erro da action: a faixa diz o motivo e que nada mudou, a linha continua e Tentar de novo reabre a confirmação', async () => {
  resposta = async () => ({ ok: false, erro: 'Esta função ainda está no código. Ela só pode ser excluída depois de sair dele.' })
  const t = await montar()
  await t.clique(botoesExcluir()[0])
  await t.clique(botaoDoDialogo('Excluir'))
  await t.depois()
  assert.equal(dialogo(), null)
  assert.match(faixaDeErro() ?? '', /Não deu para salvar: Esta função ainda está no código/)
  assert.match(faixaDeErro() ?? '', /Nada mudou/)
  assert.equal(botoesExcluir().length, 2)
  assert.ok(botoesExcluir().every(b => !(b as HTMLButtonElement).disabled), 'depois do erro nada fica travado')
  assert.equal(aviso(), '')
  await t.clique([...document.querySelectorAll('[role="alert"] button')][0])
  assert.match(dialogo()?.textContent ?? '', /Excluir Checklist revisao\?/)
})

test('action que lança: mesma faixa, sem motivo, e a linha continua', async () => {
  resposta = async () => { throw new Error('rede caiu') }
  const t = await montar()
  await t.clique(botoesExcluir()[0])
  await t.clique(botaoDoDialogo('Excluir'))
  await t.depois()
  assert.equal(faixaDeErro(), 'Não deu para salvar. Nada mudou. Tente de novo.')
  assert.equal(botoesExcluir().length, 2)
})
