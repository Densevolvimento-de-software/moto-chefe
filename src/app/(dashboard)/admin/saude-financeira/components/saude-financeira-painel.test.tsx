import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { montarDom } from '@/test/montar-dom'
import { textoVisivel } from '@/test/texto-visivel'
import type { AbaId } from '@/lib/saude-financeira/abas'
import type { Resumo } from '@/lib/saude-financeira/resumo'

const { desmontar } = montarDom()
after(desmontar)
type Tela = typeof import('./saude-financeira-painel')
let SaudeFinanceiraPainel: Tela['SaudeFinanceiraPainel']
before(async () => { ({ SaudeFinanceiraPainel } = await import('./saude-financeira-painel')) })

// 12h25 em Brasília.
const LIDO_EM = new Date('2026-12-19T15:25:00Z')

// Valores sintéticos: nenhuma loja nem número da produção. As contas fecham entre si (6 + 5 + 3 = 14 unidades, etc.).
const visaoGeral: Resumo['visaoGeral'] = {
  unidades: 14, comCobranca: 6, isentas: 5, pendentes: 3, aguardandoCobranca: 1, pendentesSemValor: 1, pendentesComValor: 2,
  mrrNominal: 2041.8, mrrAdicional: 640.1, mrrPotencial: 2681.9, arrNominal: 24501.6, arrPotencial: 32182.8,
  adesoesPendentes: 1250.5, potencialNoMes: 3932.4,
  percentuais: { comCobranca: 42.9, isentas: 35.7, pendentes: 21.4 },
  monetizacao: 42.9, monetizacaoPotencial: 57.1, acrescimoPct: 31.35,
}
const resumo: Resumo = {
  competencia: '2026-12',
  lojas: { ativas: 12, cds: 2, semFicha: 1, semValor: 0, semPrimeiroAcesso: 1, outros: 0 },
  mensalidades: { cobradas: 8, pagas: 4, aVencer: 3, vencidas: 1, elegiveisSemCobranca: 1 },
  visaoGeral,
  // As linhas fecham com os totais da Visão geral: recorrente 310 + 330,10 = 640,10; adesões 650 + 480,50 + 120 = 1.250,50.
  pendencias: {
    linhas: [
      { lojaId: 'p1', nome: 'Aguardando', adesao: 650, mensalidade: 310, motivo: 'aguardando_cobranca' },
      { lojaId: 'p2', nome: 'Contrato', adesao: 480.5, mensalidade: 330.1, motivo: 'contrato_nao_assinado' },
      { lojaId: 'p3', nome: 'Cobrada', adesao: 120, mensalidade: null, motivo: 'adesao_aberta' },
      { lojaId: 'p4', nome: 'SemValor', adesao: 0, mensalidade: null, motivo: 'sem_valor' },
    ],
    potencialInicial: 1890.6,
  },
  alertas: [
    { tipo: 'cobranca_vencida', loja: 'Vencida' },
    { tipo: 'primeira_cobranca_no_prazo', loja: 'Primeira' },
    { tipo: 'ficha_nao_cobrada', ficha: 'Ficha A', grupo: 'Grupo A', loja: null },
    { tipo: 'ficha_nao_cobrada', ficha: 'Ficha B', grupo: 'Grupo B', loja: 'Loja B' },
    { tipo: 'adesao_pendente', loja: 'Contrato' },
  ],
  tabela: [
    { lojaId: 'a', nome: 'Alfa', mensalidade: 'a_vencer', vencimento: '2026-12-24', recorrente: 329, adesao: 'aberta', adesaoPagaEm: null },
    { lojaId: 'b', nome: 'Bravo', mensalidade: 'sem_cobranca', vencimento: null, recorrente: null, adesao: 'sem_adesao', adesaoPagaEm: null },
    { lojaId: 'c', nome: 'Charlie', mensalidade: 'vencida', vencimento: '2026-12-02', recorrente: 429, adesao: 'sem_adesao', adesaoPagaEm: null },
    { lojaId: 'd', nome: 'Delta', mensalidade: 'paga', vencimento: '2026-12-05', recorrente: 529.9, adesao: 'paga', adesaoPagaEm: '2026-12-11T15:00:00Z' },
  ],
}
const vazio: Resumo = {
  competencia: '2026-12',
  lojas: { ativas: 0, cds: 0, semFicha: 0, semValor: 0, semPrimeiroAcesso: 0, outros: 0 },
  mensalidades: { cobradas: 0, pagas: 0, aVencer: 0, vencidas: 0, elegiveisSemCobranca: 0 },
  visaoGeral: {
    unidades: 0, comCobranca: 0, isentas: 0, pendentes: 0, aguardandoCobranca: 0, pendentesSemValor: 0, pendentesComValor: 0,
    mrrNominal: 0, mrrAdicional: 0, mrrPotencial: 0, arrNominal: 0, arrPotencial: 0, adesoesPendentes: 0, potencialNoMes: 0,
    percentuais: { comCobranca: null, isentas: null, pendentes: null },
    monetizacao: null, monetizacaoPotencial: null, acrescimoPct: null,
  },
  pendencias: { linhas: [], potencialInicial: 0 },
  alertas: [],
  tabela: [],
}
const comVisao = (o: Partial<Resumo['visaoGeral']>, lojas: Partial<Resumo['lojas']> = {}): Resumo =>
  ({ ...resumo, lojas: { ...resumo.lojas, ...lojas }, visaoGeral: { ...visaoGeral, ...o } })
const html = (r: Resumo, abaInicial: AbaId = 'visao-geral') => renderToStaticMarkup(createElement(SaudeFinanceiraPainel, { resumo: r, lidoEm: LIDO_EM, abaInicial }))

test('cabeçalho: competência e horário da leitura em Brasília', () => {
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Saúde financeira/)
  assert.match(texto, /dez\/2026/)
  assert.match(texto, /Leitura em 19\/12\/2026 12:25 \(horário de Brasília\)/)
})

test('resumo financeiro: MRR nominal e potencial com as lojas de cada um, unidades com lojas e CDs, ARR nominal e potencial', () => {
  // 6 com cobrança + 2 pendentes com valor = 8; a 3ª pendente não tem valor na ficha e fica fora do R$ e da contagem.
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Resumo financeiro Posição em 19\/12\/2026/)
  assert.match(texto, /MRR nominal atual R\$ 2\.041,80 6 lojas com cobrança gerada/)
  assert.match(texto, /MRR potencial R\$ 2\.681,90 8 lojas após regularização/)
  assert.match(texto, /Unidades em operação 14 12 lojas e 2 CDs/)
  assert.match(texto, /ARR nominal atual R\$ 24\.501,60/)
  assert.match(texto, /ARR potencial R\$ 32\.182,80/)
})

test('faixa de destaque: o que regularizar acrescenta por mês e em %; o aviso diz quantas pendentes ficam fora por falta de valor', () => {
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Regularizar as 2 lojas pendentes pode acrescentar R\$ 640,10\/mês à base atual \(\+31,35%\)\./)
  assert.match(texto, /1 pendente sem valor na ficha fica fora do potencial e da contagem de lojas\./)
  assert.match(textoVisivel(html(comVisao({ pendentesSemValor: 2 }))), /2 pendentes sem valor na ficha ficam fora do potencial e da contagem de lojas\./)
})

test('distribuição da operação: total no centro, legenda com contagem e %, isentas com os CDs, monetização atual e potencial, motivo das pendentes', () => {
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Distribuição da operação/)
  assert.match(texto, /14 unidades Com cobrança gerada 6 42,9% Isentas \(inclui 2 CDs\) 5 35,7% Pendentes de cobrança 3 21,4%/)
  assert.match(texto, /Monetização atual 42,9% Potencial 57,1%/)
  assert.match(texto, /Entre as pendentes: 1 sem ficha, 1 sem 1º acesso e 1 aguardando a 1ª cobrança\./)
})

test('a rosca é só desenho: o SVG fica escondido do leitor de tela, e quem lê a distribuição é a legenda', () => {
  const marcacao = html(resumo)
  assert.match(marcacao, /<div[^>]*aria-hidden="true"[^>]*>[^]*recharts/, 'o gráfico está dentro de um contêiner aria-hidden')
})

test('composição da receita: potencial no mês, barra com 3 trechos proporcionais, legenda com os valores e ARR no rodapé', () => {
  const marcacao = html(resumo)
  const texto = textoVisivel(marcacao)
  assert.match(texto, /Composição da receita Potencial no mês da regularização R\$ 3\.932,40 Mensalidades e taxas pontuais, em valores brutos\./)
  assert.match(texto, /MRR nominal atual R\$ 2\.041,80 MRR adicional potencial R\$ 640,10 Adesões pendentes R\$ 1\.250,50/)
  assert.match(texto, /ARR nominal atual R\$ 24\.501,60 ARR potencial R\$ 32\.182,80/)
  for (const v of ['2041.8', '640.1', '1250.5']) assert.match(marcacao, new RegExp(`flex-grow:${v.replace('.', '\\.')}`), `trecho de ${v}`)
})

test('observações metodológicas: recolhível, com a definição de cada número; o "?" de cada número carrega o nome dele', () => {
  const marcacao = html(resumo)
  const texto = textoVisivel(marcacao)
  assert.match(marcacao, /<details/)
  assert.match(texto, /Observações metodológicas/)
  assert.match(texto, /Soma do valor mensal da ficha das lojas que já entraram em cobrança/)
  assert.match(texto, /MRR potencial: .*lojas pendentes/)
  assert.match(texto, /A contagem de lojas soma as com cobrança gerada e as pendentes com valor na ficha/)
  assert.match(texto, /Adesões pendentes: adesões abertas das lojas que pagam mensalidade/i)
  assert.match(texto, /multiplicado por doze/)
  assert.match(texto, /Monetização potencial: .*pendentes com valor na ficha, sobre as unidades/)
  for (const nome of ['MRR nominal atual', 'MRR potencial', 'Unidades em operação', 'ARR nominal atual', 'ARR potencial',
    'Monetização atual', 'Monetização potencial', 'MRR adicional potencial', 'Adesões pendentes', 'Potencial no mês da regularização']) {
    assert.match(marcacao, new RegExp(`aria-label="Definição de ${nome}"`), nome)
  }
})

test('linha do mês e tabela: pagas, a vencer e vencidas acima da tabela; uma linha por loja elegível com mensalidade, vencimento, recorrente e adesão', () => {
  const texto = textoVisivel(html(resumo))
  assert.match(texto, /Mensalidades de dez\/2026: 4 pagas, 3 a vencer e 1 vencida\. 1 loja elegível ainda sem cobrança no mês\./)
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

// Todas as abas ficam montadas no mesmo HTML; esta pega só o painel da Visão geral (o do Simulador tem campos com unidade em %).
const soAVisaoGeral = (marcacao: string) => marcacao.split(/<div[^>]*role="tabpanel"[^>]*>/)[1]

test('sem nenhuma unidade: estado vazio sem rosca nem percentuais, zeros em reais, sem faixa, sem NaN, Infinity nem undefined', () => {
  const marcacao = html(vazio)
  const texto = textoVisivel(marcacao)
  assert.match(texto, /Nenhuma unidade em operação/)
  assert.match(texto, /MRR nominal atual R\$ 0,00 0 lojas com cobrança gerada/)
  assert.match(texto, /Nenhuma loja elegível à mensalidade/)
  assert.doesNotMatch(texto, /Regularizar/)
  assert.doesNotMatch(texto, /Monetização atual [^:]/, 'a linha de monetização some; a definição segue nas Observações')
  assert.doesNotMatch(textoVisivel(soAVisaoGeral(marcacao)), /%/)
  assert.doesNotMatch(marcacao, /recharts/)
  assert.doesNotMatch(texto, /NaN|Infinity|undefined|null/)
})

test('nominal zero: a faixa dá o valor em reais sem o percentual; sem pendente com valor a faixa some e só o aviso fica', () => {
  const nominalZero = textoVisivel(html(comVisao({ mrrNominal: 0, mrrPotencial: 640.1, acrescimoPct: null, monetizacao: 0 })))
  assert.match(nominalZero, /Regularizar as 2 lojas pendentes pode acrescentar R\$ 640,10\/mês à base atual\./)
  assert.doesNotMatch(nominalZero, /\(\+/)
  const semValor = textoVisivel(html(comVisao({ pendentesComValor: 0, mrrAdicional: 0, mrrPotencial: 2041.8, acrescimoPct: 0, pendentesSemValor: 3 })))
  assert.doesNotMatch(semValor, /Regularizar/)
  assert.match(semValor, /3 pendentes sem valor na ficha ficam fora do potencial e da contagem de lojas\./)
})

test('a contagem "lojas após regularização" só soma as pendentes com valor na ficha, junto com o R$ do MRR potencial', () => {
  const texto = textoVisivel(html(comVisao({ pendentes: 3, pendentesComValor: 0, pendentesSemValor: 3, mrrAdicional: 0, mrrPotencial: 2041.8, acrescimoPct: 0 })))
  assert.match(texto, /MRR potencial R\$ 2\.041,80 6 lojas após regularização/)
})

test('pendentes sem motivo nomeado aparecem como "outras"; com zero a legenda não as cita', () => {
  assert.match(textoVisivel(html(comVisao({}, { outros: 2 }))), /Entre as pendentes: .* e 2 outras\./)
  assert.doesNotMatch(textoVisivel(html(resumo)), /outras/)
})

test('abas: Visão geral, Comercial e Simulador, na ordem; a aba aberta é a que a página mandou', () => {
  const abas = (marcacao: string) => [...marcacao.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(true|false)"[^>]*>([^<]*)</g)].map(m => [m[2], m[1]])
  assert.deepEqual(abas(html(resumo)), [['Visão geral', 'true'], ['Comercial', 'false'], ['Simulador', 'false']])
  assert.deepEqual(abas(html(resumo, 'comercial')), [['Visão geral', 'false'], ['Comercial', 'true'], ['Simulador', 'false']])
  assert.deepEqual(abas(html(resumo, 'simulador')), [['Visão geral', 'false'], ['Comercial', 'false'], ['Simulador', 'true']])
})

test('Simulador: parte da posição ao vivo do resumo (unidades, lojas após regularizar e isentas) e já traz o resultado do padrão', () => {
  const texto = textoVisivel(html(resumo, 'simulador'))
  assert.match(texto, /Parte da posição de dez\/2026: 14 unidades, 8 lojas pagantes após a regularização e 5 isentas \(inclui 2 CDs\)\./)
  assert.match(texto, /Resultado simulado/)
  // 8 pagantes (6 com cobrança + 2 pendentes com valor) e 14 unidades, 6,5 novas por mês, 12 meses, sem cancelamento nem isentas.
  assert.match(texto, /Total de unidades 92\b/)
})

test('pendências comerciais: uma linha por loja com adesão, mensalidade e situação, e os totais da Visão geral', () => {
  const texto = textoVisivel(html(resumo, 'comercial'))
  assert.match(texto, /Pendências comerciais/)
  assert.match(texto, /Loja Adesão Mensalidade Situação/)
  assert.match(texto, /Aguardando R\$ 650,00 R\$ 310,00 Aguardando a 1ª cobrança/)
  assert.match(texto, /Contrato R\$ 480,50 R\$ 330,10 Contrato não assinado/)
  assert.match(texto, /Cobrada R\$ 120,00 Adesão em aberto/)
  assert.match(texto, /SemValor R\$ 0,00 Sem valor na ficha/)
  assert.match(texto, /Recorrente adicional R\$ 640,10\/mês Taxas de adesão R\$ 1\.250,50 Potencial inicial R\$ 1\.890,60/)
})

test('alertas comerciais: um por caso, com a loja (ou a ficha e o grupo) e o que fazer', () => {
  const texto = textoVisivel(html(resumo, 'comercial'))
  assert.match(texto, /Alertas comerciais/)
  assert.match(texto, /Vencida · cobrança vencida\./)
  assert.match(texto, /Primeira · primeira cobrança em aberto, dentro do prazo\./)
  assert.match(texto, /Ficha A · ficha do grupo Grupo A sem loja ligada: não gera cobrança\./)
  assert.match(texto, /Ficha B · ficha do grupo Grupo B ligada à loja desativada Loja B: não gera cobrança\./)
  assert.match(texto, /Contrato · adesão pendente\./)
})

test('sem pendência nem alerta: a aba Comercial diz isso, sem tabela, sem total e sem NaN', () => {
  const texto = textoVisivel(html(vazio, 'comercial'))
  assert.match(texto, /Nenhuma pendência comercial\./)
  assert.match(texto, /Nenhum alerta comercial\./)
  assert.doesNotMatch(texto, /Loja Adesão Mensalidade|Recorrente adicional/)
})
