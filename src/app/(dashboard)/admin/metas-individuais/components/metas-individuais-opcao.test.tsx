// Tela Metas individuais (#441): uma linha por grupo no desktop (tabela) e no celular (cartões), confirmação
// antes de ligar ou desligar, trava enquanto envia, e recusa que deixa a linha como estava. A action é a
// fronteira de fora (mock); o resto da tela roda de verdade.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import type { FormaNaTela } from '@/lib/comissao-forma-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados?: unknown } | { ok: false; erro: string }
// A resposta da próxima chamada fica numa variável e volta ao padrão no afterEach (não usar mockImplementationOnce).
const PADRAO = async (): Promise<Resposta> => ({ ok: true, dados: undefined })
let resposta: () => Promise<Resposta> = PADRAO
const ligar = mock.fn(async (_entrada: unknown): Promise<Resposta> => resposta())
const trocarForma = mock.fn(async (_entrada: unknown): Promise<Resposta> => resposta())
const simulador = mock.fn(async (_entrada: unknown): Promise<Resposta> => resposta())
mock.module('../actions', { namedExports: {
  ligarDesligarMetasIndividuaisAction: (e: unknown) => ligar(e),
  trocarFormaComissaoAction: (e: unknown) => trocarForma(e),
  ligarDesligarSimuladorComissaoAction: (e: unknown) => simulador(e),
} })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  ligar.mock.resetCalls()
  trocarForma.mock.resetCalls()
  simulador.mock.resetCalls()
  resposta = PADRAO
  for (const desmontar of montados.splice(0)) await desmontar()
})

const SEM_FORMA: FormaNaTela = { atual: 'Sem forma', desde: 'Desde o início', pendente: null, escolhaInicial: 'sem_forma', formaDeHoje: 'sem_forma' }
const FORMA_2: FormaNaTela = { atual: 'Forma 2 (líquido da comissão)', desde: 'Desde outubro de 2026', pendente: null, escolhaInicial: 'forma_2', formaDeHoje: 'forma_2' }
const GRUPOS = [
  { id: 'g1', nome: 'Grupo Sul', contaNome: 'Conta A', ligada: true, forma: SEM_FORMA, simuladorLigado: true },
  { id: 'g2', nome: 'Grupo Norte', contaNome: 'Conta B', ligada: false, forma: FORMA_2, simuladorLigado: false },
]
// A troca de forma vale a partir deste mês; quem decide é o servidor, a tela só mostra.
const MES_DA_VIGENCIA = '2027-01'

async function montar(grupos = GRUPOS) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { MetasIndividuaisOpcao } = await import('./metas-individuais-opcao')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(MetasIndividuaisOpcao, { grupos, mesDaVigencia: MES_DA_VIGENCIA })) })
  const esperar = () => act(() => new Promise(r => setTimeout(r, 30)))
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
  return {
    clique: async (el: Element | null | undefined) => { await clicar(el); await esperar() },
    rerender: async (novos: typeof GRUPOS) => { await act(async () => { root.render(createElement(MetasIndividuaisOpcao, { grupos: novos, mesDaVigencia: MES_DA_VIGENCIA })) }) },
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
const radioDoDialogo = (forma: string) => achar(dialogo().querySelector<HTMLInputElement>(`input[type="radio"][value="${forma}"]`), `a opção ${forma}`)
const interruptorDo = (nome: string) => achar(document.querySelector<HTMLElement>(`[role="switch"][aria-label="Simulador de ganhos de ${nome}"]`), `o simulador de ${nome}`)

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
  // Por grupo: o botão de metas, o de trocar a forma e o interruptor do simulador.
  assert.equal(cartoes().querySelectorAll('button').length, 6)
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

test('a linha mostra a forma atual, desde quando vale, e se o simulador está ligado', async () => {
  await montar()
  const norte = linhaDaTabela('Grupo Norte')
  assert.match(norte.textContent ?? '', /Forma 2 \(líquido da comissão\)/)
  assert.match(norte.textContent ?? '', /Desde outubro de 2026/)
  assert.equal(interruptorDo('Grupo Norte').getAttribute('aria-checked'), 'false')
  assert.equal(interruptorDo('Grupo Sul').getAttribute('aria-checked'), 'true')
})

test('Trocar forma abre a confirmação com o aviso do mês e as três formas; a escolha começa na que vale no mês seguinte', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Sul'), 'Trocar forma'))
  assert.match(dialogo().textContent ?? '', /Trocar a forma da comissão de Grupo Sul\?/)
  assert.match(dialogo().textContent ?? '', /Vale a partir de janeiro de 2027\. Os meses passados não mudam\./)
  const radios = [...dialogo().querySelectorAll<HTMLInputElement>('input[type="radio"]')]
  assert.deepEqual(radios.map(r => r.value), ['sem_forma', 'forma_1', 'forma_2'])
  assert.equal(radios.find(r => r.checked)?.value, 'sem_forma')
  assert.equal(trocarForma.mock.callCount(), 0)
})

test('confirmar a troca manda o grupo e a forma escolhida, e a linha mostra a troca que vale no mês seguinte', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Sul'), 'Trocar forma'))
  await clique(radioDoDialogo('forma_1'))
  await clique(botaoDoDialogo('Confirmar troca'))
  assert.deepEqual(trocarForma.mock.calls.map(c => c.arguments), [[{ grupoId: 'g1', forma: 'forma_1' }]])
  assert.match(linhaDaTabela('Grupo Sul').textContent ?? '', /A partir de janeiro de 2027: Forma 1 \(valor cheio das motos\)/)
  assert.equal(document.querySelector('[role="dialog"]'), null)
})

test('escolher a forma que vale hoje não vira troca: a linha não mostra "A partir de"', async () => {
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Norte'), 'Trocar forma'))
  await clique(radioDoDialogo('forma_2'))
  await clique(botaoDoDialogo('Confirmar troca'))
  assert.equal(trocarForma.mock.callCount(), 1)
  assert.doesNotMatch(linhaDaTabela('Grupo Norte').textContent ?? '', /A partir de/)
})

test('escolher a forma de hoje sobre uma troca pendente desfaz a pendência: a linha não mostra "A partir de"', async () => {
  const comPendente = [{
    id: 'g3', nome: 'Grupo Leste', contaNome: 'Conta C', ligada: false, simuladorLigado: true,
    forma: { atual: 'Sem forma', desde: 'Desde o início', pendente: 'A partir de janeiro de 2027: Forma 1 (valor cheio das motos)', escolhaInicial: 'forma_1' as const, formaDeHoje: 'sem_forma' as const },
  }]
  const { clique } = await montar(comPendente)
  await clique(botaoNa(linhaDaTabela('Grupo Leste'), 'Trocar forma'))
  await clique(radioDoDialogo('sem_forma'))
  await clique(botaoDoDialogo('Confirmar troca'))
  assert.equal(trocarForma.mock.callCount(), 1)
  assert.doesNotMatch(linhaDaTabela('Grupo Leste').textContent ?? '', /A partir de/)
})

test('recusa da troca: a frase aparece, a linha não muda, e Tentar de novo reabre a mesma escolha sem gravar', async () => {
  resposta = async () => ({ ok: false, erro: 'Sem permissão' })
  const { clique } = await montar()
  await clique(botaoNa(linhaDaTabela('Grupo Sul'), 'Trocar forma'))
  await clique(radioDoDialogo('forma_2'))
  await clique(botaoDoDialogo('Confirmar troca'))
  assert.match(document.body.textContent ?? '', /Sem permissão/)
  assert.match(linhaDaTabela('Grupo Sul').textContent ?? '', /Sem forma/)
  await clique(botaoNa(achar(document.querySelector<HTMLElement>('[role="alert"]'), 'o aviso de erro'), 'Tentar de novo'))
  assert.equal(radioDoDialogo('forma_2').checked, true)
  assert.equal(trocarForma.mock.callCount(), 1, 'o Tentar de novo não pode gravar sem a confirmação')
})

test('o interruptor do simulador grava o valor do pedido e a linha só muda com a resposta', async () => {
  const { clique } = await montar()
  await clique(interruptorDo('Grupo Sul'))
  assert.deepEqual(simulador.mock.calls.map(c => c.arguments), [[{ grupoId: 'g1', ligada: false }]])
  assert.equal(interruptorDo('Grupo Sul').getAttribute('aria-checked'), 'false')
})

test('recusa do simulador: a frase aparece e o interruptor volta ao valor anterior', async () => {
  resposta = async () => ({ ok: false, erro: 'Grupo não encontrado' })
  const { clique } = await montar()
  await clique(interruptorDo('Grupo Sul'))
  assert.match(document.body.textContent ?? '', /Grupo não encontrado/)
  assert.equal(interruptorDo('Grupo Sul').getAttribute('aria-checked'), 'true')
})
