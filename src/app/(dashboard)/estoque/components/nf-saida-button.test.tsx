// A forma da janela da NF de saída (#842): painel quando o grupo que emite tem a chave `nf_tributacao_editavel`, diálogo de hoje sem ela.
// A disponibilidade chega depois da abertura ("Verificando o contrato"): até lá a janela é a de hoje.

import { test, before, after, afterEach, mock } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { montarDom } from '@/test/montar-dom'
import { montarDialogo, esperar, apertarEscape, botao, clicar, dialogoAberto, DEPOIS_DA_ANIMACAO_MS } from '@/test/dialogo-em-tela'
import { SEM_EMISSAO, type DisponibilidadeNf } from '@/lib/notagateway/disponibilidade'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

const naoDeveChamar = async () => { throw new Error('Este cenário não deve chamar esta action.') }
let disponibilidade: Promise<DisponibilidadeNf> = Promise.resolve(SEM_EMISSAO)
const modulos: { restore(): void }[] = []
before(() => {
  modulos.push(mock.module('../../vendas/actions', { namedExports: {
    criarRascunhoBlingAction: naoDeveChamar, confirmarNFSaidaAction: naoDeveChamar, atualizarRascunhoBlingAction: naoDeveChamar,
  } }))
  modulos.push(mock.module('../../vendas/assinatura-actions', { namedExports: {
    verificarBloqueioNfAction: async () => ({ vendaId: 'venda-teste', bloqueio: null, podeLiberar: false }),
    liberarNfSemContratoAction: naoDeveChamar,
  } }))
  modulos.push(mock.module('../../vendas/nfe-propria-actions', { namedExports: {
    nfePropriaDisponivelAction: () => disponibilidade,
    previsualizarNfePropriaAction: async () => ({ ok: false, error: 'sem prévia neste teste' }),
    transmitirNfePropriaAction: naoDeveChamar, corrigirEReenviarNfAction: naoDeveChamar, consultarNfePropriaAction: naoDeveChamar,
    salvarFichaMotoAction: naoDeveChamar, salvarCestMotoAction: naoDeveChamar, cancelarNfePropriaAction: naoDeveChamar,
    cancelarNfeExtemporaneaAction: naoDeveChamar, descartarTentativaAction: naoDeveChamar,
  } }))
  modulos.push(mock.module('../../vendas/cartas-correcao-actions', { namedExports: {
    cartasDaNotaAction: naoDeveChamar, descartarCartaAction: naoDeveChamar, emitirCartaCorrecaoAction: naoDeveChamar, reconsultarCartasAction: naoDeveChamar,
  } }))
  modulos.push(mock.module('next/link', { defaultExport: ({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) => createElement('a', { href, className }, children) }))
})
after(() => modulos.forEach(m => m.restore()))

const montados: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

const forma = () => document.querySelector('[data-slot="dialog-content"]')?.getAttribute('data-forma') ?? null
const comTributacao = (tributacaoEditavel: boolean): DisponibilidadeNf => ({ disponivel: true, ambiente: 'Homologacao', aviso: null, tributacaoEditavel })

async function abrirJanela() {
  const { NfSaidaButton } = await import('./nf-saida-button')
  const m = await montarDialogo(NfSaidaButton, { motoId: 'moto-teste', descricao: 'Moto de teste', abrirAoMontar: true, podeAdministrar: true, papel: 'aux_adm' })
  montados.push(m.desmontar)
  await m.act(async () => { await esperar(20) })
}

test('chave ligada no grupo que emite: a janela vira painel quando a disponibilidade chega, e antes disso é a de hoje (cenário 22b)', async () => {
  let liberar!: (d: DisponibilidadeNf) => void
  disponibilidade = new Promise(resolve => { liberar = resolve })
  await abrirJanela()
  assert.match(document.body.textContent ?? '', /Verificando o contrato/)
  assert.equal(forma(), null)
  const { act } = await import('react')
  await act(async () => { liberar(comTributacao(true)); await esperar(20) })
  assert.equal(forma(), 'painel')
})

test('reabrir a mesma janela: até a resposta nova chegar, a janela é a de hoje, não a da abertura anterior (bot do #955)', async () => {
  disponibilidade = Promise.resolve(comTributacao(true))
  await abrirJanela()
  assert.equal(forma(), 'painel', 'a 1ª abertura virou painel')
  const { act } = await import('react')
  await act(async () => { apertarEscape(); await esperar(DEPOIS_DA_ANIMACAO_MS) })
  assert.ok(!dialogoAberto(), 'a janela fechou')

  let liberar!: (d: DisponibilidadeNf) => void
  disponibilidade = new Promise(resolve => { liberar = resolve })
  await act(async () => { clicar(botao('NF Saída')); await esperar(20) })
  assert.match(document.body.textContent ?? '', /Verificando o contrato/)
  assert.equal(forma(), null, 'antes da resposta nova, a janela é a de hoje')
  await act(async () => { liberar(comTributacao(false)); await esperar(20) })
  assert.equal(forma(), null)
})

test('chave desligada: a janela segue a de hoje, sem a marca de painel (cenário 22b)', async () => {
  disponibilidade = Promise.resolve(comTributacao(false))
  await abrirJanela()
  assert.match(document.body.textContent ?? '', /sem prévia neste teste/, 'a janela chegou à emissão pelo MOVA')
  assert.equal(forma(), null)
})

test('chave ligada: a área que rola reserva espaço só em cima; embaixo, o espaço vem da altura do rodapé (revisor PR3a r3)', async () => {
  disponibilidade = Promise.resolve(comTributacao(true))
  await abrirJanela()
  const area = [...document.querySelectorAll('[data-slot="dialog-content"] .overflow-y-auto')].find(el => el.classList.contains('flex-1'))
  assert.ok(area, 'a área que rola da janela')
  assert.ok(area.classList.contains('scroll-pt-16'), 'o gatilho das abas fica preso em cima')
  assert.ok(!area.classList.contains('scroll-pb-28'), 'o espaço de baixo é o do rodapé, que o efeito da conferência mede')
})
