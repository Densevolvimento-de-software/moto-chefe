import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { montarDom } from '@/test/montar-dom'
import type { Resumo } from '@/lib/saude-financeira/resumo'

const { desmontar } = montarDom()
after(desmontar)
type Tela = typeof import('./saude-financeira-painel')
let SaudeFinanceiraPainel: Tela['SaudeFinanceiraPainel']
before(async () => { ({ SaudeFinanceiraPainel } = await import('./saude-financeira-painel')) })

/** Texto que a pessoa lê: sem as tags, espaço fixo vira espaço. */
const textoVisivel = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\u00a0|&nbsp;/g, ' ').replace(/\s+/g, ' ')

// 12h25 em Brasília.
const LIDO_EM = new Date('2026-12-19T15:25:00Z')

const resumo: Resumo = {
  competencia: '2026-12',
  lojas: { ativas: 32, cds: 2, isentas: 7, elegiveis: 14, semFicha: 2, semValor: 5, semPrimeiroAcesso: 4, outros: 0, pendentes: 11 },
  mensalidades: { cobradas: 13, pagas: 6, abertas: 7, aVencer: 5, vencidas: 2, elegiveisSemCobranca: 4 },
  recorrente: { cobrado: 4479.65, pago: 2689.4, aberto: 1790.25, aVencer: 1150, vencido: 640.25 },
  acrescimo: { cobrado: 31.7, pago: 12.4 },
  implantacao: { embutida: 598.5, embutidaPaga: 249.5, adesoesPagas: { qtd: 2, valor: 1498 }, adesoesAbertas: { qtd: 4, valor: 1250.5 } },
  tabela: [
    { lojaId: 'a', nome: 'Alfa', mensalidade: 'a_vencer', vencimento: '2026-12-24', recorrente: 329, adesao: 'aberta', adesaoPagaEm: null },
    { lojaId: 'b', nome: 'Bravo', mensalidade: 'sem_cobranca', vencimento: null, recorrente: null, adesao: 'sem_adesao', adesaoPagaEm: null },
    { lojaId: 'c', nome: 'Charlie', mensalidade: 'vencida', vencimento: '2026-12-02', recorrente: 429, adesao: 'sem_adesao', adesaoPagaEm: null },
    { lojaId: 'd', nome: 'Delta', mensalidade: 'paga', vencimento: '2026-12-05', recorrente: 529.9, adesao: 'paga', adesaoPagaEm: '2026-12-11T15:00:00Z' },
  ],
}
const html = (r: Resumo) => renderToStaticMarkup(createElement(SaudeFinanceiraPainel, { resumo: r, lidoEm: LIDO_EM }))

test('cabeçalho: competência e horário da leitura em Brasília', () => {
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Saúde financeira/)
  assert.match(texto, /dez\/2026/)
  assert.match(texto, /Leitura em 19\/12\/2026 12:25 \(horário de Brasília\)/)
})

test('blocos: lojas, mensalidades do mês, receita recorrente e adesão e implantação, com os números do resumo', () => {
  const texto = textoVisivel(html(resumo))
  for (const bloco of ['Lojas', 'Mensalidades de dez/2026', 'Receita recorrente de dez/2026', 'Adesão e implantação']) assert.match(texto, new RegExp(bloco), bloco)
  assert.match(texto, /Lojas ativas 32/)
  assert.match(texto, /CDs 2/)
  assert.match(texto, /Isentas 7/)
  assert.match(texto, /Elegíveis 14/)
  assert.match(texto, /Pendentes 11 2 sem ficha, 5 sem valor, 4 sem 1º acesso/)
  assert.match(texto, /Cobradas 13/)
  assert.match(texto, /Pagas 6/)
  assert.match(texto, /Abertas 7 5 a vencer/)
  assert.match(texto, /Vencidas 2/)
  assert.match(texto, /Sem cobrança no mês 4/)
  assert.match(texto, /Cobrado R\$ 4\.479,65/)
  assert.match(texto, /Pago R\$ 2\.689,40/)
  assert.match(texto, /Aberto R\$ 1\.790,25/)
  assert.match(texto, /Multa e juros R\$ 31,70 pago: R\$ 12,40/)
  assert.match(texto, /Implantação embutida R\$ 598,50 paga: R\$ 249,50/)
  assert.match(texto, /Adesões pagas no mês 2 R\$ 1\.498,00/)
  assert.match(texto, /Adesões em aberto 4 R\$ 1\.250,50/)
})

test('tabela: uma linha por loja elegível, com mensalidade, vencimento, recorrente e adesão', () => {
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Alfa A vencer 24\/12\/2026 R\$ 329,00 Aberta/)
  assert.match(texto, /Bravo Sem cobrança no mês\s+Sem adesão/)
  assert.match(texto, /Charlie Vencida 02\/12\/2026 R\$ 429,00 Sem adesão/)
  assert.match(texto, /Delta Paga 05\/12\/2026 R\$ 529,90 Paga em 11\/12\/2026/)
})

test('sem dado pessoal nem travessão: nenhum e-mail, CNPJ ou link na tela', () => {
  const marcacao = html(resumo)
  const texto = textoVisivel(marcacao)
  assert.match(texto, /Alfa/, 'a tela tem conteúdo; o que segue só vale com ela montada')
  assert.doesNotMatch(texto, /@/)
  assert.doesNotMatch(texto, /\d{14}/)
  assert.doesNotMatch(marcacao, /href=/)
  assert.doesNotMatch(texto, /[—–]/)
})

test('sem nada no mês: zeros em reais, tabela vazia com a explicação, sem NaN', () => {
  const vazio: Resumo = {
    competencia: '2026-12',
    lojas: { ativas: 0, cds: 0, isentas: 0, elegiveis: 0, semFicha: 0, semValor: 0, semPrimeiroAcesso: 0, outros: 0, pendentes: 0 },
    mensalidades: { cobradas: 0, pagas: 0, abertas: 0, aVencer: 0, vencidas: 0, elegiveisSemCobranca: 0 },
    recorrente: { cobrado: 0, pago: 0, aberto: 0, aVencer: 0, vencido: 0 },
    acrescimo: { cobrado: 0, pago: 0 },
    implantacao: { embutida: 0, embutidaPaga: 0, adesoesPagas: { qtd: 0, valor: 0 }, adesoesAbertas: { qtd: 0, valor: 0 } },
    tabela: [],
  }
  const texto = textoVisivel(html(vazio))
  assert.match(texto, /Cobrado R\$ 0,00/)
  assert.match(texto, /Nenhuma loja elegível à mensalidade/)
  assert.doesNotMatch(texto, /NaN|undefined/)
})

test('pendentes sem motivo nomeado aparecem na nota como "outros"; com zero a nota não os cita', () => {
  const comOutros: Resumo = { ...resumo, lojas: { ...resumo.lojas, outros: 2, pendentes: 13 } }
  assert.match(textoVisivel(html(comOutros)), /Pendentes 13 2 sem ficha, 5 sem valor, 4 sem 1º acesso, 2 outros/)
  assert.doesNotMatch(textoVisivel(html(resumo)), /outros/)
})
