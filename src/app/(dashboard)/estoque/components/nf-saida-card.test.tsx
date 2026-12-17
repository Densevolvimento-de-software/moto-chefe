import { after, afterEach, before, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { NotaResumo } from '../../vendas/nfe-propria-actions'
import { montarDom } from '@/test/montar-dom'
import { botao, montarDialogo, textoDaTela } from '@/test/dialogo-em-tela'

const { desmontar: desmontarDom } = montarDom()
after(desmontarDom)

// Os módulos de ação importam o banco: o teste de tela os troca por funções que não rodam.
const naoChamada = async () => { throw new Error('Teste de tela: nenhuma ação de servidor deve rodar') }
mock.module('../../vendas/nfe-propria-actions', { namedExports: { cancelarNfePropriaAction: naoChamada, consultarNfePropriaAction: naoChamada, cancelarNfeExtemporaneaAction: naoChamada, descartarTentativaAction: naoChamada } })
// A devolução roda de verdade no diálogo (DOM); só a action, que é a fronteira com o servidor, responde o que o teste manda.
let previa: unknown = null
let resposta: unknown = null
let consulta: unknown = null
let descarte: unknown = null
mock.module('../../vendas/devolucao-actions', { namedExports: {
  previsualizarDevolucaoAction: async () => previa,
  transmitirDevolucaoAction: async () => resposta,
  consultarDevolucaoAction: async () => consulta,
  descartarDevolucaoAction: async () => descarte,
} })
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

test('devolução viva na NF: o cartão não pede outra devolução e oferece ver a que existe', () => {
  const texto = cartaoDe('aux_adm', notaDeProducao({ devolucaoViva: true }))
  assert.doesNotMatch(texto, /peça a devolução/)
  assert.doesNotMatch(texto, /Devolver NF/)
  assert.match(texto, /Ver devolução/)
})

// Devolução na tela: o cartão avisa a NF só quando a devolução foi autorizada nesta janela (#711 D4).
const montados: (() => Promise<void>)[] = []
afterEach(async () => { for (const d of montados.splice(0)) await d() })

async function esperarQue(act: (f: () => Promise<void>) => Promise<void>, condicao: () => boolean) {
  for (let i = 0; i < 100 && !condicao(); i++) await act(() => new Promise(r => setImmediate(r)))
  assert.ok(condicao(), 'a tela não chegou ao estado esperado')
}

const previaDaNota = {
  ok: true,
  original: { numero: '1234', serie: '1', data: '10/12/2026', cliente: 'Comprador sintético', chassi: 'CHASSI-SINTETICO-0001', valor: 9990, emitente: 'Grupo Exemplo' },
  campos: {
    natureza: 'Devolução de venda', cfop: '', cstIcms: '60', aliquotaIcms: '0', baseIcms: '', cstPis: '98', aliquotaPis: '0',
    cstCofins: '98', aliquotaCofins: '0', cstIpi: '', aliquotaIpi: '', cstIbsCbs: '000', classTribIbsCbs: '000001', difal: {}, levarVeiculo: false,
  },
  interestadual: false, ciclomotor: false, devolucoes: [], podeEmitir: null,
}

async function abrirDevolucao(onAtualizada: (n: NotaResumo) => void) {
  const { act, clique, preencher, desmontar } = await montarDialogo(NfSaidaCard, { nota: notaDeProducao(), onAtualizada, podeAdministrar: true, papel: 'aux_adm' })
  montados.push(desmontar)
  await clique('Devolver NF')
  await esperarQue(act, () => textoDaTela().includes('NF original'))
  return { clique, preencher }
}

test('fechar a devolução que a Nota Gateway autorizou avisa a NF: o cartão passa a ter a devolução viva (#711 D4)', async () => {
  previa = previaDaNota
  resposta = { ok: true, devolucao: { id: 'dev-1', ambiente: 'Producao', status: 'Autorizada', motivoStatus: null, numero: '9001', serie: '1', linkDanfe: null, linkXml: null, criadoEm: agora, enviandoDesde: agora, podeDescartar: false } }
  const avisos: NotaResumo[] = []
  const { clique, preencher } = await abrirDevolucao(n => avisos.push(n))
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  await clique('Fechar')
  assert.equal(avisos.length, 1)
  assert.equal(avisos[0].devolucaoViva, true)
})

test('fechar a devolução sem mudança não avisa a NF', async () => {
  previa = previaDaNota
  const avisos: NotaResumo[] = []
  const { clique } = await abrirDevolucao(n => avisos.push(n))
  assert.ok(botao('Voltar'))
  await clique('Voltar')
  assert.equal(avisos.length, 0)
})

test('NF com a marca de cancelamento: o selo diz Cancelando…, oferece Consultar e não tem cancelar nem carta de correção (#720)', () => {
  const texto = textoVisivel(renderToStaticMarkup(createElement(NfSaidaCard, { nota: { ...nota, status: 'SolicitandoCancelamento' }, podeAdministrar: true, papel: 'aux_adm', onAtualizada: () => {} })))
  assert.match(texto, /Cancelando…/)
  assert.match(texto, /Consultar/)
  assert.doesNotMatch(texto, /Cancelar NF/)
  assert.doesNotMatch(texto, /Carta de correção/)
})

test('selo da NF no cartão: Autorizada e Não autorizada com o texto e as classes de seloDoStatus', () => {
  const selo = (status: string) => renderToStaticMarkup(createElement(NfSaidaCard, { nota: { ...nota, status }, podeAdministrar: false, papel: 'vendedor', onAtualizada: () => {} }))
  assert.ok(selo('Autorizada').includes('<span class="inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium border-success/30 bg-success/10 text-success">Autorizada</span>'))
  assert.ok(selo('Negada').includes('<span class="inline-flex h-5 items-center rounded-full border px-2 text-xs font-medium border-destructive/30 bg-destructive/10 text-destructive">Não autorizada</span>'))
})

test('linha da NF no cartão: Autorizada em com o dia e hora de Brasília, e Nota Gateway com o status em font-mono (o diálogo da devolução usa o mesmo markup)', () => {
  const html = renderToStaticMarkup(createElement(NfSaidaCard, { nota, podeAdministrar: false, papel: 'vendedor', onAtualizada: () => {} }))
  assert.match(textoVisivel(html), /Autorizada em \d{2}\/\d{2} às \d{2}:\d{2}/)
  assert.ok(html.includes('<span class="text-[0.625rem] text-muted-foreground wrap-anywhere" title="Status como a Nota Gateway devolve">Nota Gateway: <span class="font-mono">Autorizada</span></span>'))
})

const devolucaoNa = (status: string, enviandoDesde = agora, podeDescartar = false) => ({
  id: 'dev-1', ambiente: 'Producao', status, motivoStatus: null, numero: null, serie: null, linkDanfe: null, linkXml: null, criadoEm: agora, enviandoDesde, podeDescartar,
})

test('devolução em Processando: fechar o diálogo avisa a NF de que a devolução está viva (#711 D4)', async () => {
  previa = previaDaNota
  resposta = { ok: true, devolucao: devolucaoNa('Processando') }
  const avisos: NotaResumo[] = []
  const { clique, preencher } = await abrirDevolucao(n => avisos.push(n))
  await preencher('devolucao-motivo', 'Cliente desistiu')
  await preencher('devolucao-cfop', '1411')
  await clique('Transmitir devolução')
  await clique('Fechar')
  assert.equal(avisos.length, 1)
  assert.equal(avisos[0].devolucaoViva, true)
})

test('devolução descartada na janela: fechar avisa a NF com devolucaoViva false (#711 D4)', async () => {
  const ha20Minutos = new Date(Date.now() - 20 * 60 * 1000).toISOString()
  previa = { ...previaDaNota, devolucoes: [devolucaoNa('Enviando', ha20Minutos, true)], podeEmitir: 'Já existe uma devolução desta nota' }
  descarte = { ok: true, devolucao: devolucaoNa('Descartada') }
  const avisos: NotaResumo[] = []
  const { act, clique, desmontar } = await montarDialogo(NfSaidaCard, { nota: notaDeProducao({ devolucaoViva: true }), onAtualizada: n => avisos.push(n), podeAdministrar: true, papel: 'aux_adm' })
  montados.push(desmontar)
  await clique('Ver devolução')
  await esperarQue(act, () => textoDaTela().includes('A Nota Gateway ainda não respondeu'))
  await clique('Descartar tentativa')
  await clique('Descartar tentativa')
  await clique('Voltar')
  assert.equal(avisos.length, 1)
  assert.equal(avisos[0].devolucaoViva, false)
})
