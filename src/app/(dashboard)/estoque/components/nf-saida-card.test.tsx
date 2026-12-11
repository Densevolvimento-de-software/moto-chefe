import { before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { NotaResumo } from '../../vendas/nfe-propria-actions'

// Os módulos de ação importam o banco: o teste de tela os troca por funções que não rodam.
const naoChamada = async () => { throw new Error('Teste de tela: nenhuma ação de servidor deve rodar') }
mock.module('../../vendas/nfe-propria-actions', { namedExports: { cancelarNfePropriaAction: naoChamada, consultarNfePropriaAction: naoChamada, cancelarNfeExtemporaneaAction: naoChamada, descartarTentativaAction: naoChamada } })
mock.module('../../vendas/devolucao-actions', { namedExports: { previsualizarDevolucaoAction: naoChamada, transmitirDevolucaoAction: naoChamada, consultarDevolucaoAction: naoChamada, descartarDevolucaoAction: naoChamada } })
mock.module('../../vendas/cartas-correcao-actions', { namedExports: { cartasDaNotaAction: naoChamada, descartarCartaAction: naoChamada, emitirCartaCorrecaoAction: naoChamada, reconsultarCartasAction: naoChamada } })
let NfSaidaCard: typeof import('./nf-saida-card').NfSaidaCard
before(async () => { ({ NfSaidaCard } = await import('./nf-saida-card')) })

// Autorizada agora: dentro do prazo de cancelamento, com carta de correção possível.
const agora = new Date().toISOString()
const nota: NotaResumo = {
  id: 'nota-teste', ambiente: 'producao', status: 'Autorizada', motivoStatus: null, numero: '10', serie: '1',
  linkDanfe: null, linkXml: null, criadoEm: agora, dataAutorizacao: agora, cancelamento: null, chave: null, devolucaoViva: false, temDadosDaVenda: true,
}

/** Texto que a pessoa lê: sem as tags, espaço fixo vira espaço. */
const textoVisivel = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/ |&nbsp;/g, ' ').replace(/\s+/g, ' ')
const textoDoCard = (podeAdministrar: boolean) =>
  textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota, podeAdministrar, papel: podeAdministrar ? 'aux_adm' : 'vendedor', onAtualizada: () => {} })))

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
  textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota: { ...nota, devolucaoViva: true, ...extra }, podeAdministrar: true, papel: 'aux_adm', onAtualizada: () => {} })))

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

// Produção autorizada, com chave e data de autorização: a NF que a devolução aceita, salvo o que o teste muda.
const diasAtras = (dias: number) => new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString()
const notaDeProducao = (extra: Partial<NotaResumo> = {}): NotaResumo => ({
  ...nota, ambiente: 'Producao', numero: '1234', chave: '3'.repeat(44), dataAutorizacao: diasAtras(3), ...extra,
})
const cartaoDe = (papel: string, n: NotaResumo) =>
  textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota: n, papel, podeAdministrar: papel === 'aux_adm', onAtualizada: () => {} })))

test('devolução: aux_adm vê Devolver NF na NF de produção autorizada há mais de 24h', () => {
  assert.match(cartaoDe('aux_adm', notaDeProducao()), /Devolver NF/)
})

test('devolução: sem os dados da venda na NF, o cartão não mostra o botão e diz o porquê, a frase do servidor (#711 B1)', () => {
  const texto = cartaoDe('aux_adm', notaDeProducao({ temDadosDaVenda: false }))
  assert.doesNotMatch(texto, /Devolver NF/)
  assert.ok(texto.includes('Esta NF não tem os dados da venda guardados (nota antiga ou importada): não dá para montar a devolução'))
})

test('devolução: o vendedor vê a NF, mas não o botão nem a frase do porquê', () => {
  const texto = cartaoDe('vendedor', notaDeProducao({ dataAutorizacao: diasAtras(0.1) }))
  assert.match(texto, /NF 1234 · série 1/)
  assert.doesNotMatch(texto, /Devolver NF/)
  assert.doesNotMatch(texto, /em vez de devolver/)
})

test('devolução: dentro das 24h, sem botão e com a frase do servidor', () => {
  const texto = cartaoDe('aux_adm', notaDeProducao({ dataAutorizacao: diasAtras(0.1) }))
  assert.match(texto, /Dentro das 24h, cancele a NF em vez de devolver/)
  assert.doesNotMatch(texto, /Devolver NF/)
})

test('devolução: NF cancelada e NF sem chave de acesso mostram a frase do servidor, sem botão', () => {
  const cancelada = cartaoDe('aux_adm', notaDeProducao({ status: 'Cancelada' }))
  assert.match(cancelada, /Esta NF foi cancelada ou recusada: não há o que devolver/)
  assert.doesNotMatch(cancelada, /Devolver NF/)
  const semChave = cartaoDe('aux_adm', notaDeProducao({ chave: null }))
  assert.match(semChave, /A NF ainda não tem número e chave de acesso: não dá para devolver/)
  assert.doesNotMatch(semChave, /Devolver NF/)
})
