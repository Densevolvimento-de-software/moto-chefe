// Formulário de nova demanda (#631): a recusa do servidor (a do CD, por exemplo) chega ao usuário como aviso com a frase, sem anunciar
// sucesso, sem abrir o recibo e sem limpar o que foi preenchido; a demanda aceita avisa (ou abre o recibo, quando há sinal) e limpa o
// formulário. A action, a busca de cliente e as maquininhas são a fronteira de fora; o resto roda de verdade.
import { act } from 'react'
import test, { after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { montarDom } from '@/test/montar-dom'
import { clicar, escolher } from '@/test/eventos-dom'
import { botao, esperar, montarDialogo, seletorDe, textoDaTela } from '@/test/dialogo-em-tela'
import { campoPorPlaceholder, NOME_DO_CLIENTE, preencherSinal } from '@/test/sinal-em-tela'
import { FRASE_CD_SO_MOTO } from '@/lib/loja-cd'

const { desmontar: desmontarDom } = montarDom()

type Resposta = { ok: true; dados: { id: string } } | { ok: false; erro: string }
const ACEITA: Resposta = { ok: true, dados: { id: 'd-1' } }
let resposta: Resposta = ACEITA
const avisos: { tipo: 'erro' | 'sucesso'; texto: string }[] = []
const enviados: { lojaId: string }[] = []
const mocks = [
  mock.module('../actions', { namedExports: { criarDemandaAction: async (dados: { lojaId: string }) => { enviados.push(dados); return resposta } } }),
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
  enviados.length = 0
})

/** Monta a tela desenhada para a `l-1`, ou sem loja fixa para quem escolhe, e devolve como redesenhá-la. */
async function montar(lojaFixa: string | null = 'l-1') {
  const { NovaDemandaForm } = await import('./nova-demanda-form')
  const props = {
    lojas: [{ id: 'l-1', nome: 'Loja' }, { id: 'l-2', nome: 'Loja Dois' }], lojaIdFixa: lojaFixa,
    modelos: [{ id: 'm-1', marca: 'Marca', modelo: 'X1' }], cores: ['Preta'],
  }
  const t = await montarDialogo(NovaDemandaForm, props)
  montados.push(t.desmontar)
  return { redesenharNaLoja: (lojaIdFixa: string) => t.redesenhar({ ...props, lojaIdFixa }) }
}

async function preencher(comSinal: boolean) {
  await escolher(seletorDe('Modelo'), 'm-1')
  await escolher(seletorDe('Cor'), 'Preta')
  if (comSinal) {
    await clicar(document.querySelector('input[type="checkbox"]'))
    await preencherSinal()
  }
}

async function enviar(comSinal: boolean) {
  const registrar = botao(comSinal ? 'Registrar demanda + recibo' : 'Registrar demanda') as HTMLButtonElement
  assert.equal(registrar.disabled, false, 'o formulário preenchido tem de habilitar o botão')
  await clicar(registrar)
  await act(async () => { await esperar(20) })
}

for (const comSinal of [false, true]) {
  test(`recusa do servidor ${comSinal ? 'com' : 'sem'} sinal: mostra a frase como aviso, não anuncia sucesso, não abre o recibo e mantém o que foi preenchido`, async () => {
    await montar()
    await preencher(comSinal)
    resposta = { ok: false, erro: FRASE_CD_SO_MOTO }
    await enviar(comSinal)
    assert.deepEqual(avisos, [{ tipo: 'erro', texto: FRASE_CD_SO_MOTO }])
    assert.equal(textoDaTela().includes('Demanda com sinal registrada'), false)
    assert.equal(document.querySelector('a[href$="/imprimir"]'), null)
    assert.equal(seletorDe('Modelo').value, 'm-1')
    if (comSinal) assert.equal(campoPorPlaceholder('Nome completo do cliente').value, NOME_DO_CLIENTE)
  })
}

test('quem é preso à loja, com a tela redesenhada em outra, envia a loja nova, que é a que o campo mostra', async () => {
  const t = await montar()
  await t.redesenharNaLoja('l-2')
  await preencher(false)
  assert.equal(document.querySelector<HTMLInputElement>('input[disabled]')!.value, 'Loja Dois')
  await enviar(false)
  assert.deepEqual(enviados.map(e => e.lojaId), ['l-2'])
})

test('quem escolhe a loja envia a do seletor', async () => {
  await montar(null)
  await clicar(document.querySelector('[data-slot="select-trigger"]'))
  await act(async () => { await esperar(30) })
  const opcao = [...document.querySelectorAll('[role="option"]')].find(o => (o.textContent ?? '').startsWith('Loja Dois'))
  assert.ok(opcao, 'opção Loja Dois não encontrada')
  // O item do base-ui só aceita o clique que começou nele: o pressionar vem antes, como no navegador.
  await act(async () => { opcao.dispatchEvent(new window.Event('pointerdown', { bubbles: true })) })
  await clicar(opcao)
  await preencher(false)
  await enviar(false)
  assert.deepEqual(enviados.map(e => e.lojaId), ['l-2'])
})

test('demanda aceita sem sinal avisa o sucesso e limpa o formulário', async () => {
  await montar()
  await preencher(false)
  await enviar(false)
  assert.deepEqual(avisos, [{ tipo: 'sucesso', texto: 'Demanda registrada' }])
  assert.equal(seletorDe('Modelo').value, '')
})

test('demanda aceita com sinal abre o recibo da demanda gravada, sem aviso', async () => {
  await montar()
  await preencher(true)
  await enviar(true)
  assert.deepEqual(avisos, [])
  assert.ok(textoDaTela().includes('Demanda com sinal registrada!'))
  assert.equal(document.querySelector('a[href="/demandas/d-1/imprimir"]')?.textContent?.trim(), 'Imprimir recibo')
})
