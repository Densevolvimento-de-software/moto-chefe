// Tela Metas individuais (#441): uma linha por grupo no desktop (tabela) e no celular (cartões), confirmação
// antes de ligar ou desligar, trava enquanto envia, e recusa que deixa a linha como estava. A action é a
// fronteira de fora (mock); o resto da tela roda de verdade.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados?: unknown } | { ok: false; erro: string }
// A resposta da próxima chamada fica numa variável e volta ao padrão no afterEach (não usar mockImplementationOnce).
const PADRAO = async (): Promise<Resposta> => ({ ok: true, dados: undefined })
let resposta: () => Promise<Resposta> = PADRAO
const ligar = mock.fn(async (_entrada: unknown): Promise<Resposta> => resposta())
mock.module('../actions', { namedExports: {
  ligarDesligarMetasIndividuaisAction: (e: unknown) => ligar(e),
} })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  ligar.mock.resetCalls()
  resposta = PADRAO
  for (const desmontar of montados.splice(0)) await desmontar()
})

const GRUPOS = [
  { id: 'g1', nome: 'Grupo Sul', contaNome: 'Conta A', ligada: true },
  { id: 'g2', nome: 'Grupo Norte', contaNome: 'Conta B', ligada: false },
]

async function montar(grupos = GRUPOS) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MetasIndividuaisOpcao } = await import('./metas-individuais-opcao')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(MetasIndividuaisOpcao, { grupos })) })
  const esperar = () => act(() => new Promise(r => setTimeout(r, 30)))
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return {
    clique: async (el: Element | null | undefined) => { await clicar(el); await esperar() },
    rerender: async (novos: typeof GRUPOS) => { await act(async () => { root.render(createElement(MetasIndividuaisOpcao, { grupos: novos })) }) },
    esperar,
  }
}

const achar = <T extends Element>(el: T | null | undefined, o: string): T => {
  assert.ok(el, `não achou ${o}`)
  return el
}
const tabela = () => achar(document.querySelector<HTMLTableElement>('table[aria-label="Metas individuais por grupo"]'), 'a tabela (desktop)')
const cartoes = () => achar(document.querySelector('[aria-label="Metas individuais por grupo, no celular"]'), 'os cartões (celular)')
const linhaDaTabela = (nome: string) => achar([...tabela().querySelectorAll('tbody tr')].find(tr => (tr.textContent ?? '').includes(nome)), `a linha de ${nome}`)
const botaoNa = (el: Element, rotulo: string) => achar([...el.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === rotulo), `o botão ${rotulo}`)
const dialogo = () => achar(document.querySelector<HTMLElement>('[role="dialog"]'), 'a confirmação')
const botaoDoDialogo = (rotulo: string) => botaoNa(dialogo(), rotulo)

test('uma linha por grupo na tabela: nome, conta, situação e o botão que muda o estado', async () => {
  await montar()
  assert.equal(tabela().querySelectorAll('tbody tr').length, 2)
  const sul = linhaDaTabela('Grupo Sul')
  assert.match(sul.textContent ?? '', /Conta A/)
  assert.match(sul.textContent ?? '', /Ligada/)
  assert.ok(botaoNa(sul, 'Desligar'))
  const norte = linhaDaTabela('Grupo Norte')
  assert.match(norte.textContent ?? '', /Desligada/)
  assert.ok(botaoNa(norte, 'Ligar'))
})

test('no celular, os cartões mostram o mesmo estado e o mesmo botão de cada grupo', async () => {
  await montar()
  const texto = cartoes().textContent ?? ''
  assert.match(texto, /Grupo Sul[\s\S]*Ligada/)
  assert.match(texto, /Grupo Norte[\s\S]*Desligada/)
  assert.equal(cartoes().querySelectorAll('button').length, 2)
})

test('ligar pede confirmação e não chama a action antes de confirmar', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  assert.match(dialogo().textContent ?? '', /Ligar metas individuais\?/)
  assert.match(dialogo().textContent ?? '', /Grupo Norte/)
  assert.match(dialogo().textContent ?? '', /Vale na hora/)
  assert.equal(ligar.mock.callCount(), 0)
})

test('desligar mostra que o card some e que as metas ficam guardadas', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Sul'), 'Desligar'))
  assert.match(dialogo().textContent ?? '', /Desligar metas individuais\?/)
  assert.match(dialogo().textContent ?? '', /O card some/)
  assert.match(dialogo().textContent ?? '', /ficam guardadas/)
  assert.equal(ligar.mock.callCount(), 0)
})

test('cancelar a confirmação não grava e deixa a linha como estava', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Cancelar'))
  assert.equal(ligar.mock.callCount(), 0)
  assert.ok(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
})

test('confirmar ligar envia o grupo e o novo valor, e a linha passa a Ligada', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Ligar'))
  assert.deepEqual(ligar.mock.calls.map(c => c.arguments), [[{ grupoId: 'g2', ligada: true }]])
  const norte = linhaDaTabela('Grupo Norte')
  assert.match(norte.textContent ?? '', /Ligada/)
  assert.ok(botaoNa(norte, 'Desligar'))
})

test('enquanto envia, o diálogo trava: Cancelar desabilitado, Escape não fecha', async () => {
  let soltar: (r: Resposta) => void = () => {}
  resposta = () => new Promise<Resposta>(r => { soltar = r })
  const { clique, esperar } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Ligar'))
  assert.equal(botaoDoDialogo('Cancelar').disabled, true)
  assert.equal(botaoDoDialogo('Ligando').disabled, true)
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await esperar()
  assert.ok(document.querySelector('[role="dialog"]'), 'Escape fechou a confirmação durante o envio')
  soltar({ ok: true, dados: undefined })
  await esperar()
})

test('recusa: a frase da action aparece na tela e a linha continua Desligada', async () => {
  resposta = async () => ({ ok: false, erro: 'Grupo não encontrado' })
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Ligar'))
  assert.match(document.body.textContent ?? '', /Grupo não encontrado/)
  const norte = linhaDaTabela('Grupo Norte')
  assert.match(norte.textContent ?? '', /Desligada/)
  assert.ok(botaoNa(norte, 'Ligar'))
})

test('Tentar de novo reabre a confirmação do mesmo grupo e valor, e só a confirmação grava', async () => {
  resposta = async () => ({ ok: false, erro: 'Grupo não encontrado' })
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Ligar'))
  await clique(botaoNa(achar(document.querySelector<HTMLElement>('[role="alert"]'), 'o aviso de erro'), 'Tentar de novo'))
  assert.match(dialogo().textContent ?? '', /Ligar metas individuais\?/)
  assert.match(dialogo().textContent ?? '', /Grupo Norte/)
  assert.equal(ligar.mock.callCount(), 1, 'o Tentar de novo não pode gravar sem a confirmação')
  resposta = PADRAO
  await clique(botaoDoDialogo('Ligar'))
  assert.deepEqual(ligar.mock.calls.map(c => c.arguments), [[{ grupoId: 'g2', ligada: true }], [{ grupoId: 'g2', ligada: true }]])
})

test('a página nova do servidor vence o valor gravado antes na tela', async () => {
  const { clique, rerender } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Ligar'))
  assert.match(linhaDaTabela('Grupo Norte').textContent ?? '', /Ligada/)
  await rerender([GRUPOS[0], { ...GRUPOS[1], ligada: false }])
  assert.match(linhaDaTabela('Grupo Norte').textContent ?? '', /Desligada/)
})

test('se a action lança, a tela mostra a frase de falha, fecha a confirmação e a linha fica como estava', async () => {
  resposta = async () => { throw new Error('conexão caiu') }
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Ligar'))
  await clique(botaoDoDialogo('Ligar'))
  assert.match(document.body.textContent ?? '', /Não deu para gravar agora/)
  assert.equal(document.querySelector('[role="dialog"]'), null)
  assert.match(linhaDaTabela('Grupo Norte').textContent ?? '', /Desligada/)
})
