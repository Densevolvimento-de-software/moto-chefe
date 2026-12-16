// Editar moto (#941): o campo Status mostra as mesmas opções, na mesma ordem, e envia o mesmo
// valor depois da lista única de status. Salvar mostra no toast a recusa que a action devolve como valor (#404, #631).
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { ResultadoAction } from '@/lib/resultado-action'
import { DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar } from '@/test/dialogo-em-tela'
import { montarDom } from '@/test/montar-dom'

const { dom, desmontar: desmontarDom } = montarDom()
const enviados: Record<string, unknown>[] = []
const sucessos: string[] = []
const erros: string[] = []
const SALVO = async (): Promise<ResultadoAction> => ({ ok: true, dados: undefined })
let respostaDoSalvar = SALVO
const mocks = [
  mock.module('../actions', {
    namedExports: { editarMotoAction: async (_id: string, dados: Record<string, unknown>) => { enviados.push(dados); return respostaDoSalvar() } },
  }),
  mock.module('sonner', { namedExports: { toast: { success: (m: string) => { sucessos.push(m) }, error: (m: string) => { erros.push(m) } } } }),
]
after(() => { mocks.forEach(m => m.restore()); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  respostaDoSalvar = SALVO
  enviados.length = 0
  sucessos.length = 0
  erros.length = 0
})

const MOTO = {
  id: 'moto-1', chassi: 'LXYTCK0000000013', cor: 'PRETO', motor: 'M1', modeloId: 'modelo-1', lojaId: 'loja-1',
  notaFiscalEntrada: '44080', disponibilidade: null,
}

async function montar(status: string) {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { EditarMotoButton } = await import('./editar-moto-button')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(createElement(EditarMotoButton, {
      moto: { ...MOTO, status }, lojas: [{ id: 'loja-1', nome: 'Centro' }], modelos: [{ id: 'modelo-1', modelo: 'JET' }], temVenda: false,
    }))
  })
  montados.push(() => act(async () => { root.unmount(); container.remove() }))
  const disparar = (el: Element, tipo: string) => act(async () => {
    const Evento = tipo.startsWith('pointer') ? dom.window.PointerEvent ?? dom.window.MouseEvent : dom.window.MouseEvent
    el.dispatchEvent(new Evento(tipo, { bubbles: true, button: 0 } as MouseEventInit))
  })
  // Botão e gatilho do select: só o click. Com apertar e soltar no gatilho separados por 200 ms ou
  // mais (CI lento), o select do base-ui fecha no soltar e o teste não acha as opções.
  const clicar = (el: Element) => disparar(el, 'click')
  // Opção do select: o base-ui escolhe no soltar, então vai a sequência inteira.
  const escolher = async (el: Element) => {
    for (const tipo of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) await disparar(el, tipo)
  }
  const botao = (texto: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)!
  await clicar(botao('Editar'))
  // O select que fica no mesmo bloco do rótulo "Status".
  const gatilhoStatus = () => [...document.querySelectorAll('[role=dialog] label')]
    .find(l => l.textContent?.trim() === 'Status')?.parentElement?.querySelector('[role=combobox]')
  return { clicar, escolher, botao, gatilhoStatus }
}

// Um fluxo só: o select do base-ui aberto num teste não abre de novo no seguinte do mesmo arquivo.
// P4 (#7): o admin corrige "Caixa → Em transporte" pelo Editar moto.
test('Status: gatilho com o rótulo; opções Em transporte, Caixa, Montada e Garantia, nessa ordem; Em transporte envia "em_transporte"', async () => {
  const t = await montar('caixa')
  // O gatilho traz a seta do select depois do texto.
  assert.equal(t.gatilhoStatus()?.textContent?.replace('▼', '').trim(), 'Caixa')
  await t.clicar(t.gatilhoStatus()!)
  const opcoes = [...document.querySelectorAll('[role=option]')]
  assert.deepEqual(opcoes.map(o => o.textContent?.trim()), ['Em transporte', 'Caixa', 'Montada', 'Garantia'])
  await t.escolher(opcoes.find(o => o.textContent?.trim() === 'Em transporte')!)
  await t.clicar(t.botao('Salvar'))
  assert.deepEqual(enviados.map(d => d.status), ['em_transporte'])
})

// Os testes abaixo não abrem o select. A janela do base-ui só fecha depois da animação de saída; a espera
// fica dentro do act para as mudanças de estado que vêm depois do clique não saírem do act.
async function esperarAnimacao() {
  const { act } = await import('react')
  await act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
}

test('Salvar: a recusa que a action devolve como valor aparece no toast com a frase do servidor, sem dizer que atualizou, e a janela segue aberta', async () => {
  const frase = 'Moto com reserva ou venda em andamento não vai para o CD. Resolva antes de transferir.'
  respostaDoSalvar = async () => ({ ok: false, erro: frase })
  const t = await montar('montada')
  await t.clicar(t.botao('Salvar'))
  await esperarAnimacao()
  assert.deepEqual(erros, [frase])
  assert.deepEqual(sucessos, [])
  assert.equal(dialogoAberto(), true)
})

test('Salvar: atualizou, toast de sucesso, sem erro, e a janela fecha', async () => {
  const t = await montar('montada')
  await t.clicar(t.botao('Salvar'))
  await esperarAnimacao()
  assert.deepEqual(sucessos, ['Moto atualizada!'])
  assert.deepEqual(erros, [])
  assert.equal(dialogoAberto(), false)
})

test('Salvar: erro lançado pela action (falha interna) aparece no toast com a mensagem dele e a janela segue aberta', async () => {
  respostaDoSalvar = async () => { throw new Error('falha interna') }
  const t = await montar('montada')
  await t.clicar(t.botao('Salvar'))
  await esperarAnimacao()
  assert.deepEqual(erros, ['falha interna'])
  assert.deepEqual(sucessos, [])
  assert.equal(dialogoAberto(), true)
})
