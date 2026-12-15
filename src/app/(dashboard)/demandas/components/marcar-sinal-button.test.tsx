// Diálogo de marcar o sinal de uma demanda (#631): a recusa do servidor (a do CD, por exemplo) chega ao usuário como aviso com a frase,
// o diálogo segue aberto com o que foi preenchido e nada anuncia sucesso; o sinal aceito avisa e fecha o diálogo. A action, a busca de
// cliente e as maquininhas são a fronteira de fora; o resto roda de verdade.
import { act } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar } from '@/test/eventos-dom'
import { botao, DEPOIS_DA_ANIMACAO_MS, dialogoAberto, esperar, montarDialogo } from '@/test/dialogo-em-tela'
import { campoPorPlaceholder, NOME_DO_CLIENTE, preencherSinal } from '@/test/sinal-em-tela'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const { desmontar: desmontarDom } = montarDom()

type Resposta = { ok: true; dados: { id: string } } | { ok: false; erro: string }
const ACEITA: Resposta = { ok: true, dados: { id: 'd-1' } }
let resposta: Resposta = ACEITA
const avisos: { tipo: 'erro' | 'sucesso'; texto: string }[] = []
const mocks = [
  mock.module('../actions', { namedExports: { marcarSinalDemandaAction: async () => resposta, desmarcarSinalDemandaAction: async () => undefined } }),
  mock.module('../../vendas/actions', { namedExports: { buscarClientePorCpfAction: async () => null } }),
  mock.module('@/components/use-maquininhas', { namedExports: { useMaquininhas: () => [] } }),
  mock.module('sonner', { namedExports: { toast: {
    error: (texto: string) => { avisos.push({ tipo: 'erro', texto }) },
    success: (texto: string) => { avisos.push({ tipo: 'sucesso', texto }) },
  } } }),
]
after(() => { for (const m of mocks) m.restore(); desmontarDom() })

const montados: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const desmontar of montados.splice(0)) await desmontar()
  resposta = ACEITA
  avisos.length = 0
})

async function abrirEPreencher() {
  const { MarcarSinalButton } = await import('./marcar-sinal-button')
  const t = await montarDialogo(MarcarSinalButton, { demandaId: 'd-1', sinalRecebido: false, valorSinal: null, isAdmin: false })
  montados.push(t.desmontar)
  await clicar(botao('Marcar sinal'))
  await preencherSinal()
}

async function confirmar() {
  const confirma = botao('Confirmar sinal + gerar recibo') as HTMLButtonElement
  assert.equal(confirma.disabled, false, 'o sinal preenchido tem de habilitar o botão')
  await clicar(confirma)
  await act(async () => { await esperar(DEPOIS_DA_ANIMACAO_MS) })
}

test('recusa do servidor mostra a frase como aviso, mantém o diálogo aberto com o que foi preenchido e não anuncia sucesso', async () => {
  await abrirEPreencher()
  resposta = { ok: false, erro: FRASE_CD_SO_MOTO }
  await confirmar()
  assert.deepEqual(avisos, [{ tipo: 'erro', texto: FRASE_CD_SO_MOTO }])
  assert.equal(dialogoAberto(), true)
  assert.equal(campoPorPlaceholder('Nome completo do cliente').value, NOME_DO_CLIENTE)
})

test('sinal aceito avisa o sucesso e fecha o diálogo', async () => {
  await abrirEPreencher()
  await confirmar()
  assert.deepEqual(avisos, [{ tipo: 'sucesso', texto: 'Sinal registrado — recibo disponível' }])
  assert.equal(dialogoAberto(), false)
})
