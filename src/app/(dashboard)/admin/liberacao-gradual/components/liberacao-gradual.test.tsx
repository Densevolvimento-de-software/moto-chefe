// Tela Liberação gradual (#364, B1): lista das funções com filtros, folha com "Ligar para todos" e "Desligar", as duas
// confirmações, trava enquanto envia, erro de gravação com o motivo. A action é a fronteira de fora (mock); o resto roda.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar, escolher } from '@/test/eventos-dom'
import { apertarEscape, DEPOIS_DA_ANIMACAO_MS, esperar } from '@/test/dialogo-em-tela'
import type { FuncaoDaTela, GrupoDaTela } from '@/lib/liberacao-gradual-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados?: unknown } | { ok: false; erro: string }
const PADRAO = async (): Promise<Resposta> => ({ ok: true })
let respostaEstado: () => Promise<Resposta> = PADRAO
const mudarEstado = mock.fn(async (_entrada: unknown): Promise<Resposta> => respostaEstado())
mock.module('../actions', { namedExports: { mudarEstadoAction: (e: unknown) => mudarEstado(e) } })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  mudarEstado.mock.resetCalls()
  respostaEstado = PADRAO
  for (const desmontar of montados.splice(0)) await desmontar()
})

// Chaves distintas só aqui: a lista do código tem uma só, e a tela acha a função aberta pela chave.
const chave = (c: string) => c as FuncaoDaTela['chave']
const FUNCOES: FuncaoDaTela[] = [
  { chave: chave('agenda'), nome: 'Agenda de entregas', estado: 'escolhidos', idsMarcados: ['g1', 'g2', 'g3', 'g4'] },
  { chave: chave('pedido'), nome: 'Pedido com vários itens', estado: 'todos', idsMarcados: [] },
  { chave: chave('teste'), nome: 'Função de teste', estado: 'desligada', idsMarcados: [] },
]

// 30 grupos em 6 Contas: g1 a g30, "Grupo 1" a "Grupo 30".
const GRUPOS: GrupoDaTela[] = Array.from({ length: 30 }, (_, i) => ({ id: `g${i + 1}`, nome: `Grupo ${i + 1}`, contaId: `c${Math.floor(i / 5) + 1}`, contaNome: `Conta ${Math.floor(i / 5) + 1}` }))

async function montar(funcoes = FUNCOES, grupos = GRUPOS) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { LiberacaoGradual } = await import('./liberacao-gradual')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(LiberacaoGradual, { funcoes, grupos })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  const depois = () => act(() => esperar(DEPOIS_DA_ANIMACAO_MS))
  // O que o revalidatePath faz depois de gravar: a página manda as funções com o estado novo.
  const novasProps = (novas: FuncaoDaTela[]) => act(async () => { root.render(createElement(LiberacaoGradual, { funcoes: novas, grupos })) })
  return { clique: async (el: Element | null | undefined) => { await clicar(el); await act(() => esperar(30)) }, depois, novasProps }
}

const texto = () => document.body.textContent ?? ''
const botao = (rotulo: string) => [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === rotulo)
const linha = (nome: string) => [...document.querySelectorAll('li button')].find(b => (b.textContent ?? '').startsWith(nome))
const selectDeEstado = () => document.querySelector<HTMLSelectElement>('select[aria-label="Estado"]')!
const campoDeBusca = () => document.querySelector<HTMLInputElement>('input[aria-label="Buscar função"]')!
const contador = () => document.querySelector('[role="status"]')?.textContent
const dialogos = () => [...document.querySelectorAll('[data-slot="dialog-content"]')]
// O botão que confirma é o último do rodapé da última janela aberta (a confirmação fica por cima da folha).
const botaoQueConfirma = () => [...document.querySelectorAll('[data-slot="dialog-footer"]')].at(-1)?.querySelectorAll('button').item(1)
const faixaDeErro = () => document.querySelector('[role="alert"] p')?.textContent

test('a lista mostra cada função com a situação em palavras simples, e o contador "X de Y funções"', async () => {
  await montar()
  assert.equal(linha('Agenda de entregas')?.textContent, 'Agenda de entregas4 de 30 grupos veem')
  assert.equal(linha('Pedido com vários itens')?.textContent, 'Pedido com vários itensTodos veem')
  assert.equal(linha('Função de teste')?.textContent, 'Função de testeNinguém vê ainda')
  assert.equal(contador(), '3 de 3 funções')
  assert.doesNotMatch(texto(), /chave|órfã|escolhidos/i)
})

test('filtro por estado e busca sem acento diminuem a lista e o contador; sem resultado, diz que nada foi achado', async () => {
  await montar()
  await escolher(selectDeEstado(), 'todos')
  assert.equal(contador(), '1 de 3 funções')
  assert.equal(linha('Agenda de entregas'), undefined)
  await escolher(selectDeEstado(), '')
  await digitar(campoDeBusca(), 'FUNCAO')
  assert.equal(contador(), '1 de 3 funções')
  assert.ok(linha('Função de teste'))
  await digitar(campoDeBusca(), 'inexistente')
  assert.equal(contador(), '0 de 3 funções')
  assert.ok(texto().includes('Nada encontrado com esses filtros'))
})

test('o select de estado mostra o texto das opções, não o valor interno', async () => {
  await montar()
  const opcoes = [...selectDeEstado().options].map(o => o.textContent)
  assert.deepEqual(opcoes, ['Todos os estados', 'Ninguém vê ainda', 'Alguns grupos veem', 'Todos veem'])
})

test('tocar numa função abre a folha com o nome, a situação e só os botões que fazem sentido', async () => {
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  assert.equal(dialogos().length, 1)
  assert.ok(texto().includes('4 de 30 grupos veem'))
  assert.ok(botao('Ligar para todos') && botao('Desligar') && botao('Fechar'))
  await clique(botao('Fechar'))
  await depois()
  await clique(linha('Pedido com vários itens'))
  assert.ok(botao('Desligar') && !botao('Ligar para todos'))
  await clique(botao('Fechar'))
  await depois()
  await clique(linha('Função de teste'))
  assert.ok(botao('Ligar para todos') && !botao('Desligar'))
})

test('Ligar para todos pede confirmação com o efeito e não grava antes; cancelar não grava', async () => {
  const { clique } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  assert.ok(texto().includes('Ligar Agenda de entregas para todos?'))
  assert.ok(texto().includes('Os 30 grupos passam a ver a função em até 30 segundos. Grupo novo também vai ver.'))
  assert.equal(mudarEstado.mock.callCount(), 0)
  await clique(botao('Cancelar'))
  assert.equal(mudarEstado.mock.callCount(), 0)
  assert.equal(dialogos().length, 1, 'só a confirmação fechou; a folha segue aberta')
})

test('confirmar Ligar para todos envia só a função e o estado "todos"; dá certo: a confirmação fecha e diz Salvo', async () => {
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  await depois()
  assert.deepEqual(mudarEstado.mock.calls.map(c => c.arguments), [[{ chave: 'agenda', estado: 'todos' }]])
  assert.equal(dialogos().length, 1)
  assert.ok(texto().includes('Salvo. Ligada para todos.'))
})

test('Desligar pede confirmação, diz que os grupos ligados são desmarcados, e envia o estado "desligada"', async () => {
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Desligar'))
  assert.ok(texto().includes('Desligar Agenda de entregas?'))
  assert.ok(texto().includes('Ninguém mais vê a função, em até 30 segundos. Os grupos ligados hoje são desmarcados.'))
  assert.equal(mudarEstado.mock.callCount(), 0)
  await clique(botaoQueConfirma())
  await depois()
  assert.deepEqual(mudarEstado.mock.calls.map(c => c.arguments), [[{ chave: 'agenda', estado: 'desligada' }]])
  assert.ok(texto().includes('Salvo. Desligada.'))
})

test('enquanto envia: botões travados, "Ligando" no lugar do rótulo, Escape não fecha e um segundo clique não envia de novo', async () => {
  let liberar: () => void = () => {}
  respostaEstado = () => new Promise<Resposta>(r => { liberar = () => r({ ok: true }) })
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  assert.equal(botao('Ligando')?.disabled, true)
  assert.equal(botao('Cancelar')?.disabled, true)
  assert.equal(botao('Fechar')?.disabled, true)
  await clique(botao('Ligando'))
  await clique(botao('Desligar'))
  assert.equal(mudarEstado.mock.callCount(), 1)
  const { act } = await import('react')
  await act(async () => { apertarEscape() })
  await depois()
  assert.equal(dialogos().length, 2, 'Escape não fechou nada durante o envio')
  assert.ok(texto().includes('Ligar Agenda de entregas para todos?'))
  await act(async () => { liberar(); await esperar(30) })
  await depois()
  assert.equal(dialogos().length, 1)
})

test('Escape sem envio fecha só a confirmação', async () => {
  const { clique, depois } = await montar()
  const { act } = await import('react')
  await clique(linha('Agenda de entregas'))
  await clique(botao('Desligar'))
  await act(async () => { apertarEscape() })
  await depois()
  assert.equal(texto().includes('Desligar Agenda de entregas?'), false)
  assert.equal(dialogos().length, 1)
  assert.equal(mudarEstado.mock.callCount(), 0)
})

test('recusa da action: a frase do servidor aparece com "Tentar de novo", e Tentar de novo reabre a confirmação', async () => {
  respostaEstado = async () => ({ ok: false, erro: 'Sem permissão' })
  const { clique, depois } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Desligar'))
  await clique(botaoQueConfirma())
  await depois()
  assert.equal(faixaDeErro(), 'Não deu para salvar: Sem permissão. Nada mudou. Tente de novo.')
  assert.equal(texto().includes('Salvo.'), false)
  assert.equal(texto().includes('Desligar Agenda de entregas?'), false, 'a confirmação fechou')
  await clique(botao('Tentar de novo'))
  assert.ok(texto().includes('Desligar Agenda de entregas?'))
  assert.equal(faixaDeErro(), undefined, 'o erro sai ao tentar de novo')
  assert.equal(mudarEstado.mock.callCount(), 1, 'tentar de novo só reabre; quem envia é o botão da confirmação')
})

test('falha inesperada (a action lança) vira a frase de nada mudou, sem quebrar a tela', async () => {
  respostaEstado = async () => { throw new Error('banco fora') }
  const { clique, depois } = await montar()
  await clique(linha('Função de teste'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  await depois()
  assert.equal(faixaDeErro(), 'Não deu para salvar. Nada mudou. Tente de novo.')
  assert.ok(botao('Ligar para todos'), 'a folha segue aberta e utilizável')
})

test('a folha e as confirmações não têm o X: só os botões do protótipo', async () => {
  const { clique } = await montar()
  await clique(linha('Agenda de entregas'))
  assert.equal(document.querySelector('[data-slot="dialog-close"]'), null)
  await clique(botao('Desligar'))
  assert.equal(document.querySelector('[data-slot="dialog-close"]'), null)
})

// No celular os dois campos têm 44 px de altura, como no protótipo (390 px); a área de toque por pseudo-elemento não
// vale para select e input. Do md em diante voltam à altura de 36 px.
test('o select de estado e a busca têm 44 px de altura no celular', async () => {
  await montar()
  for (const campo of [selectDeEstado(), campoDeBusca()]) {
    assert.ok(campo.className.includes('max-md:h-11'), campo.getAttribute('aria-label') ?? '')
  }
})

// Teste de proteção (sem vermelho antes): a tela já não depende de um ramo que a própria action muda, mas é o defeito
// que o AGENTS.md cita para Server Action com revalidatePath, e só o navegador o mostrava.
test('depois de gravar, a página manda as funções novas: a folha segue aberta na mesma função, o "Salvo" fica e os botões mudam', async () => {
  const { clique, depois, novasProps } = await montar()
  await clique(linha('Agenda de entregas'))
  await clique(botao('Ligar para todos'))
  await clique(botaoQueConfirma())
  await depois()
  assert.ok(texto().includes('Salvo. Ligada para todos.'))
  assert.ok(botao('Ligar para todos'), 'antes da página nova, a folha ainda mostra o estado de antes')
  await novasProps(FUNCOES.map(f => f.nome === 'Agenda de entregas' ? { ...f, estado: 'todos', idsMarcados: [] } : f))
  await depois()
  assert.equal(dialogos().length, 1, 'a folha segue aberta')
  assert.ok(texto().includes('Agenda de entregas'))
  assert.ok(texto().includes('Todos veem'), 'a situação da folha é a nova')
  assert.ok(texto().includes('Salvo. Ligada para todos.'), 'o Salvo continua')
  assert.equal(botao('Ligar para todos'), undefined, 'o botão que acabou de valer some')
  assert.ok(botao('Desligar'))
  assert.equal(botao('Fechar')?.disabled, false)
})
