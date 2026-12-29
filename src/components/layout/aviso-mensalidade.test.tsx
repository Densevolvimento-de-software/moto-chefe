// Faixa do topo do sócio (#704, variante A do protótipo): uma linha por loja com cobrança em aberto, a vencer ou vencida, cada uma com
// "Pagar" para a /mensalidade; o grupo de uma loja só mantém a frase de antes de ser por loja. Os valores e as datas são os do protótipo
// aprovado (hoje = 14/12/2026).
import { createElement } from 'react'
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { AvisoMensalidade } from './aviso-mensalidade'
import type { LojaEmAberto, SituacaoMensalidade } from '@/lib/mensalidade/bloqueio'

const HOJE = '2026-12-14'
const VERMELHA = 'bg-destructive/10 text-destructive'
const AMBAR = 'bg-warning/10 text-warning'

const loja = (nome: string, o: Partial<LojaEmAberto>): LojaEmAberto =>
  ({ lojaId: nome, nome, tipo: 'mensalidade', vencimento: '2026-12-20', total: 399, bloqueada: false, ...o })
const BAIRRO_3_DIAS = loja('Loja Bairro', { vencimento: '2026-12-11', total: 407.38 })
const BAIRRO_BLOQUEADA = loja('Loja Bairro', { vencimento: '2026-12-08', total: 407.78, bloqueada: true })
const CENTRO_3_DIAS = loja('Loja Centro', { vencimento: '2026-12-11', total: 407.38 })

/** As linhas da faixa: classes de cor e texto corrido (o "Pagar" é o link da linha). */
function faixa(situacao: Partial<SituacaoMensalidade>, grupoAtivo = 'Grupo Norte', hoje = HOJE) {
  const html = renderToStaticMarkup(createElement(AvisoMensalidade, { situacao: { bloqueado: false, lojas: [], unico: false, outros: [], ...situacao }, grupoAtivo, hoje }))
  return [...html.matchAll(/<div class="([^"]*)">(.*?)<\/div>/g)].map(m => ({
    cor: m[1].includes('bg-destructive/10') ? VERMELHA : m[1].includes('bg-warning/10') ? AMBAR : '?',
    texto: m[2].replace(/<[^>]+>/g, ''),
    pagar: [...m[2].matchAll(/<a [^>]*href="([^"]*)"[^>]*>(Pagar|Ver)<\/a>/g)].map(a => `${a[2]} -> ${a[1]}`),
  }))
}

test('grupo de uma loja só, a vencer: a frase de hoje com o grupo, em âmbar', () => {
  assert.deepEqual(faixa({ unico: true, lojas: [loja('Loja Única', {})] }, 'Grupo Sul'), [
    { cor: AMBAR, texto: 'Mensalidade do MOVA de Grupo Sul: R$ 399,00, vence em 20/12/2026.Pagar', pagar: ['Pagar -> /mensalidade'] },
  ])
})

test('grupo de uma loja só, vencida: a frase de hoje, em vermelho', () => {
  assert.deepEqual(faixa({ unico: true, lojas: [loja('Loja Única', { vencimento: '2026-12-11', total: 407.38 })] }, 'Grupo Sul'), [
    { cor: VERMELHA, texto: 'Mensalidade do MOVA de Grupo Sul: R$ 407,38, venceu em 11/12/2026.Pagar', pagar: ['Pagar -> /mensalidade'] },
  ])
})

test('loja venceu há 3 dias: a linha cita a loja, fica vermelha e leva à /mensalidade', () => {
  assert.deepEqual(faixa({ lojas: [BAIRRO_3_DIAS] }), [
    { cor: VERMELHA, texto: 'Mensalidade do MOVA da loja Loja Bairro: R$ 407,38, venceu em 11/12/2026.Pagar', pagar: ['Pagar -> /mensalidade'] },
  ])
})

test('loja ainda a vencer, num grupo de duas lojas: âmbar, como a faixa de hoje', () => {
  assert.deepEqual(faixa({ lojas: [loja('Loja Bairro', { vencimento: '2026-12-20' })] }).map(l => [l.cor, l.texto]), [
    [AMBAR, 'Mensalidade do MOVA da loja Loja Bairro: R$ 399,00, vence em 20/12/2026.Pagar'],
  ])
})

test('loja bloqueada (6º dia): a linha ganha "Loja bloqueada."', () => {
  assert.deepEqual(faixa({ lojas: [BAIRRO_BLOQUEADA] }).map(l => [l.cor, l.texto]), [
    [VERMELHA, 'Mensalidade do MOVA da loja Loja Bairro: R$ 407,78, venceu em 08/12/2026. Loja bloqueada.Pagar'],
  ])
})

test('as duas lojas atrasadas: uma linha para cada, na ordem recebida (a bloqueada em cima), cada uma com o seu "Pagar"', () => {
  assert.deepEqual(faixa({ lojas: [BAIRRO_BLOQUEADA, CENTRO_3_DIAS] }), [
    { cor: VERMELHA, texto: 'Mensalidade do MOVA da loja Loja Bairro: R$ 407,78, venceu em 08/12/2026. Loja bloqueada.Pagar', pagar: ['Pagar -> /mensalidade'] },
    { cor: VERMELHA, texto: 'Mensalidade do MOVA da loja Loja Centro: R$ 407,38, venceu em 11/12/2026.Pagar', pagar: ['Pagar -> /mensalidade'] },
  ])
})

test('outro grupo da Rede com cobrança em aberto: a linha dos outros grupos de hoje, sem mudança, abaixo da loja', () => {
  assert.deepEqual(faixa({ lojas: [BAIRRO_3_DIAS], outros: [{ nome: 'Grupo Sul', bloqueado: false }] }).map(l => [l.cor, l.texto, l.pagar]), [
    [VERMELHA, 'Mensalidade do MOVA da loja Loja Bairro: R$ 407,38, venceu em 11/12/2026.Pagar', ['Pagar -> /mensalidade']],
    [AMBAR, 'Outros grupos da sua empresa com mensalidade ou adesão em aberto: Grupo SulVer', ['Ver -> /mensalidade']],
  ])
  assert.ok(faixa({ outros: [{ nome: 'Grupo Sul', bloqueado: true }, { nome: 'Grupo Leste', bloqueado: false }] })[0].texto.includes('Grupo Sul (bloqueado), Grupo Leste'))
})

test('adesão aberta da loja nova: vermelha, com o valor sem multa e a frase de que a loja só acessa depois do pagamento', () => {
  assert.deepEqual(faixa({ lojas: [loja('Loja Bairro', { tipo: 'adesao', vencimento: '2026-12-14', total: 1500, bloqueada: true })] }), [
    { cor: VERMELHA, texto: 'Adesão do MOVA da loja Loja Bairro: R$ 1.500,00. A loja só acessa o sistema depois do pagamento.Pagar', pagar: ['Pagar -> /mensalidade'] },
  ])
})

test('vencimento em dia não útil: âmbar até o prazo sem multa e vermelha depois; o "venceu em" segue com a data do vencimento', () => {
  // 25/12/2026 é feriado numa sexta: o prazo é a segunda, 28/12.
  const em = (hoje: string) => faixa({ lojas: [loja('Loja Bairro', { vencimento: '2026-12-25' })] }, 'Grupo Norte', hoje).map(l => [l.cor, l.texto])
  const frase = 'Mensalidade do MOVA da loja Loja Bairro: R$ 399,00, venceu em 25/12/2026.Pagar'
  assert.deepEqual(em('2026-12-26'), [[AMBAR, frase]])
  assert.deepEqual(em('2026-12-28'), [[AMBAR, frase]])
  assert.deepEqual(em('2026-12-29'), [[VERMELHA, frase]])
})

test('vencimento em dia útil: âmbar no dia e vermelha no dia seguinte', () => {
  const cor = (hoje: string) => faixa({ lojas: [CENTRO_3_DIAS] }, 'Grupo Norte', hoje).map(l => l.cor) // 11/12/2026, sexta
  assert.deepEqual(cor('2026-12-11'), [AMBAR])
  assert.deepEqual(cor('2026-12-12'), [VERMELHA])
})

test('adesão com vencimento em feriado continua vermelha', () => {
  const adesao = loja('Loja Bairro', { tipo: 'adesao', vencimento: '2026-12-25', total: 1500, bloqueada: true })
  assert.deepEqual(faixa({ lojas: [adesao] }, 'Grupo Norte', '2026-12-26').map(l => l.cor), [VERMELHA])
})

test('sem loja com cobrança em aberto nem outro grupo, a faixa não aparece', () => {
  assert.deepEqual(faixa({}), [])
})
