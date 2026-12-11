import { before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { NotaResumo } from '../../vendas/nfe-propria-actions'

// Os módulos de ação importam o banco: o teste de tela os troca por funções que não rodam.
const naoChamada = async () => { throw new Error('Teste de tela: nenhuma ação de servidor deve rodar') }
mock.module('../../vendas/nfe-propria-actions', { namedExports: { cancelarNfePropriaAction: naoChamada, consultarNfePropriaAction: naoChamada, cancelarNfeExtemporaneaAction: naoChamada, descartarTentativaAction: naoChamada } })
mock.module('../../vendas/cartas-correcao-actions', { namedExports: { cartasDaNotaAction: naoChamada, descartarCartaAction: naoChamada, emitirCartaCorrecaoAction: naoChamada, reconsultarCartasAction: naoChamada } })
let NfSaidaCard: typeof import('./nf-saida-card').NfSaidaCard
before(async () => { ({ NfSaidaCard } = await import('./nf-saida-card')) })

// Autorizada agora: dentro do prazo de cancelamento, com carta de correção possível.
const agora = new Date().toISOString()
const nota: NotaResumo = {
  id: 'nota-teste', ambiente: 'producao', status: 'Autorizada', motivoStatus: null, numero: '10', serie: '1',
  linkDanfe: null, linkXml: null, criadoEm: agora, dataAutorizacao: agora, cancelamento: null, devolucaoViva: false,
}

/** Texto que a pessoa lê: sem as tags, espaço fixo vira espaço. */
const textoVisivel = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/ |&nbsp;/g, ' ').replace(/\s+/g, ' ')
const textoDoCard = (podeAdministrar: boolean) =>
  textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota, podeAdministrar, onAtualizada: () => {} })))

test('vendedor com permissão vê a NF autorizada, mas não o prazo, o cancelamento nem a carta de correção', () => {
  const texto = textoDoCard(false)
  assert.match(texto, /NF 10 · série 1/)
  assert.doesNotMatch(texto, /Dá para cancelar/)
  assert.doesNotMatch(texto, /Cancelar NF/)
  assert.doesNotMatch(texto, /Carta de correção/)
})

test('administração vê o prazo, o botão de cancelar e a carta de correção na mesma NF', () => {
  const texto = textoDoCard(true)
  assert.match(texto, /Dá para cancelar até/)
  assert.match(texto, /Cancelar NF/)
  assert.match(texto, /Carta de correção/)
})

const FRASE_DEVOLUCAO = 'Esta NF tem NF de devolução: não dá para cancelar'
const textoComDevolucao = (extra: Partial<NotaResumo>) =>
  textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota: { ...nota, devolucaoViva: true, ...extra }, podeAdministrar: true, onAtualizada: () => {} })))

test('NF autorizada no prazo com devolução viva: a frase no lugar do botão de cancelar (#706 C5)', () => {
  const texto = textoComDevolucao({})
  assert.match(texto, new RegExp(FRASE_DEVOLUCAO))
  assert.doesNotMatch(texto, /Cancelar NF/)
  assert.doesNotMatch(texto, /Dá para cancelar até/)
})

test('NF fora do prazo com devolução viva: a frase, sem o cancelamento liberado pela SEFAZ (#706 C5)', () => {
  const doisDias = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString()
  const texto = textoComDevolucao({ dataAutorizacao: doisDias })
  assert.match(texto, new RegExp(FRASE_DEVOLUCAO))
  assert.doesNotMatch(texto, /Cancelar NF liberada/)
})

test('cancelamento negado com devolução viva: a frase, sem o botão de tentar de novo (#706 C5)', () => {
  const texto = textoComDevolucao({ status: 'CancelamentoNegado', motivoStatus: '215 - Rejeição' })
  assert.match(texto, new RegExp(FRASE_DEVOLUCAO))
  assert.doesNotMatch(texto, /Tentar de novo/)
})

test('NF com a marca de cancelamento: o selo diz Cancelando…, oferece Consultar e não tem cancelar nem carta de correção (#720)', () => {
  const texto = textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota: { ...nota, status: 'SolicitandoCancelamento' }, podeAdministrar: true, onAtualizada: () => {} })))
  assert.match(texto, /Cancelando…/)
  assert.match(texto, /Consultar/)
  assert.doesNotMatch(texto, /Cancelar NF/)
  assert.doesNotMatch(texto, /Carta de correção/)
})
