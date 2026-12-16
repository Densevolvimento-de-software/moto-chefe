// Tela de emitir cupom (#631): a recusa do servidor (a do CD, por exemplo) chega ao usuário como aviso com a frase e o formulário
// segue aberto, sem a tela do código; o cupom emitido mostra o código. A action é a fronteira de fora; o resto roda de verdade.
import { createElement } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, digitar } from '@/test/eventos-dom'
import { dialogoAberto, esperar, textoDaTela, DEPOIS_DA_ANIMACAO_MS } from '@/test/dialogo-em-tela'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

type Resposta = { ok: true; dados: { id: string; codigo: string } } | { ok: false; erro: string }
let resposta: Resposta = { ok: true, dados: { id: 'c-1', codigo: 'REV-ABC123' } }
const avisos: string[] = []
mock.module('../actions', { namedExports: { emitirCupomAction: async () => resposta } })
mock.module('sonner', { namedExports: { toast: { error: (texto: string) => { avisos.push(texto) } } } })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  resposta = { ok: true, dados: { id: 'c-1', codigo: 'REV-ABC123' } }
  avisos.length = 0
})

async function montar() {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { EmitirCupomDialog } = await import('./emitir-cupom-dialog')
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(createElement(EmitirCupomDialog, { lojas: [{ id: 'l-1', nome: 'Loja' }], lojaUsuarioId: 'l-1', isAdmin: false })) })
  let montado = true
  montados.push(() => act(async () => { if (!montado) return; montado = false; root.unmount(); container.remove() }))
}

const botaoDoDialog = (texto: string) =>
  [...document.querySelector('[data-slot="dialog-content"]')!.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === texto)

async function abrirEPreencher() {
  await clicar([...document.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === 'Emitir cupom'))
  await digitar(document.querySelector<HTMLInputElement>('input[placeholder="Nome de quem recebe o cupom"]')!, 'Cliente de teste')
}

test('recusa do servidor mostra a frase como aviso, mantém o formulário aberto e não mostra código', async () => {
  await montar()
  await abrirEPreencher()
  resposta = { ok: false, erro: FRASE_CD_SO_MOTO }
  await clicar(botaoDoDialog('Emitir cupom'))
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.deepEqual(avisos, [FRASE_CD_SO_MOTO])
  assert.equal(dialogoAberto(), true)
  assert.equal(textoDaTela().includes('Cupom emitido'), false)
  assert.equal(document.querySelector<HTMLInputElement>('input[placeholder="Nome de quem recebe o cupom"]')!.value, 'Cliente de teste')
})

test('cupom emitido mostra o código para anotar, sem aviso de erro', async () => {
  await montar()
  await abrirEPreencher()
  await clicar(botaoDoDialog('Emitir cupom'))
  await esperar(DEPOIS_DA_ANIMACAO_MS)
  assert.deepEqual(avisos, [])
  assert.ok(textoDaTela().includes('REV-ABC123'))
})
