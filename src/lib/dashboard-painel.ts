import { percentualDesconto, type SomaDescontos } from '@/lib/desconto'
import { calcularPremiacao } from '@/lib/premiacao'
import { calcularComissaoForma2, comissaoSobre, textoMesmoPeriodo, type ComissaoDaForma, type ResultadoComissao } from '@/lib/comissao-painel'
import { fmtPercentual } from '@/lib/folha-tela'
import { plural } from '@/lib/texto'
import { notaDaEstimativa, type EstimativaDoPeriodo } from '@/lib/comissao-estimada'
import { centavos } from '@/lib/centavos'

// Que números o topo do dashboard mostra para cada papel (#281). Regras copiadas dos
// cards antigos (kpi-cards.tsx); módulo puro para dar para testar sem banco.

export type KPIs = {
  totalVendas: number
  faturamento: number
  estoque: number
  valorEstoque: number
  transferenciasPendentes: number
  garantiasAtivas: number
  osAbertas: number
}

export type EntradaPainel = {
  kpis: KPIs
  kpisAnt: KPIs
  papel: string
  isVendedor: boolean
  motoMaisVendida: { modelo: string; total: number } | null
  conciliacaoPendentes: number
  faturamentoOS: { servicos: number; pecas: number }
  faixasOTE: { valorMinimoVendas: string; premiacao: string }[]
  // Liga/desliga do simulador do grupo (#559): o card Premiação OTE segue o mesmo valor.
  simuladorLigado: boolean
  // Mecânico com a Liberação gradual do painel sem faturamento: nenhum valor em R$ de venda ou de OS da loja.
  ocultaFaturamento?: boolean
  descontos?: SomaDescontos
  // Vendedor com meta (#444): o faturamento cheio do período, para a faixa do topo. Ausente = painel de hoje.
  faturamentoCheio?: { atual: number; anterior: number }
  // Sócio com um vendedor escolhido no filtro (#444): o líquido dele no lugar do ticket médio.
  liquidoDoVendedor?: { atual: number; anterior: number }
  // Vendedor de grupo com forma 2 (#512): o cheio do período e o percentual do mês. O líquido vem de kpis/kpisAnt.
  comissaoForma2?: ComissaoDaForma
  // Vendedor de grupo com forma 1 (#516): a comissão sobre o cheio das motos, com o cheio do mesmo período do mês anterior.
  comissaoForma1?: ComissaoDaForma
  // Vendedor de grupo com forma 2 (#513): o desconto estimado da taxa de cartão nas vendas ainda não conciliadas, atual e no mês anterior.
  estimativaComissao?: { atual: EstimativaDoPeriodo; anterior: EstimativaDoPeriodo }
}

export type Variacao = { sentido: 'alta' | 'baixa' | 'igual'; texto: string }
export type Manchete = { rotulo: string; valor: string; variacao: Variacao | null; anterior: string; serie: 'valor' | 'quantidade' | null; destaque?: boolean; comparacao?: string; estimada?: boolean }
export type ItemFaixa = { rotulo: string; valor: string; destaque?: boolean; estimada?: boolean }
export type FaixaComissao = { itens: ItemFaixa[]; nota: string | null }
export type Indicador = { rotulo: string; valor: string; alerta: boolean; href?: string; dica?: string }

// Os mesmos dois papéis do dashboard (page.tsx). isAdmin() de @/lib/auth é só admin_geral
// e puxa o banco, o que tiraria este módulo do teste puro.
const ADMINS = ['admin_geral', 'admin_socio']
// Taxa fixa herdada do card antigo; SimuladorComissaoOTE usa a do cadastro do vendedor.
const COMISSAO_PADRAO = 0.005

// toLocaleString põe espaço sem quebra (U+00A0) depois do R$; troca por espaço comum para o texto e os testes compararem igual.
export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ')

export function variacao(atual: number, anterior: number): Variacao | null {
  if (atual === 0 && anterior === 0) return null
  // Sem base de comparação, "+100%" mentiria: o período anterior foi zero.
  if (anterior === 0) return { sentido: 'alta', texto: 'novo' }
  const pct = Math.round((atual - anterior) / anterior * 100)
  if (pct === 0) return { sentido: 'igual', texto: '0%' }
  return { sentido: pct > 0 ? 'alta' : 'baixa', texto: `${pct > 0 ? '+' : ''}${pct}%` }
}

function manchete(rotulo: string, atual: number, anterior: number, fmt: (v: number) => string, serie: Manchete['serie']): Manchete {
  return { rotulo, valor: fmt(atual), variacao: variacao(atual, anterior), anterior: fmt(anterior), serie }
}

function indicadorDesconto(d: SomaDescontos, faturamento: number): Indicador {
  const pct = percentualDesconto(d.margem, faturamento)
  const partes = [plural(d.qtd, 'venda', 'vendas')]
  if (pct > 0) partes.push(`${pct}% do faturamento`)
  if (d.estimados > 0) partes.push(plural(d.estimados, 'estimada', 'estimadas'))
  return { rotulo: 'Descontos', valor: brl(d.margem), alerta: false, dica: partes.join(' · ') }
}

const qtd = (v: number) => String(v)
const ticket = (k: KPIs) => k.totalVendas ? k.faturamento / k.totalVendas : 0

export function montarPainel(e: EntradaPainel): { manchete: Manchete[]; indicadores: Indicador[]; faixaComissao?: FaixaComissao } {
  const { kpis, kpisAnt } = e
  if (e.isVendedor) {
    const premiacao = calcularPremiacao(kpis.faturamento, e.faixasOTE)
    const premiacaoAnt = calcularPremiacao(kpisAnt.faturamento, e.faixasOTE)
    const varPremiacao = variacao(premiacao, premiacaoAnt)
    const indicadores: Indicador[] = [
      { rotulo: 'Mais vendida', valor: e.motoMaisVendida ? `${e.motoMaisVendida.modelo} (${e.motoMaisVendida.total})` : '—', alerta: false },
    ]
    if (e.simuladorLigado) indicadores.push({ rotulo: 'Premiação OTE', valor: brl(premiacao), alerta: false, dica: `${varPremiacao ? `${varPremiacao.texto} · ` : ''}${brl(premiacaoAnt)} no período anterior` })
    if (e.descontos) indicadores.push(indicadorDesconto(e.descontos, kpis.faturamento))
    const motos = manchete('Motos vendidas', kpis.totalVendas, kpisAnt.totalVendas, qtd, 'quantidade')
    if (e.comissaoForma1) {
      const { card, faixa } = montarComissaoForma1(e.comissaoForma1)
      return {
        manchete: [semSerie(manchete('Faturamento', e.comissaoForma1.cheio.atual, e.comissaoForma1.cheio.anterior, brl, 'valor')), semSerie(motos), card],
        indicadores,
        faixaComissao: faixa,
      }
    }
    if (e.comissaoForma2) {
      const { card, faixa } = montarComissaoForma2(kpis, e.comissaoForma2, e.estimativaComissao)
      return {
        manchete: [semSerie(manchete('Faturamento', e.comissaoForma2.cheio.atual, e.comissaoForma2.cheio.anterior, brl, 'valor')), semSerie(motos), card],
        indicadores,
        faixaComissao: faixa,
      }
    }
    if (e.faturamentoCheio) {
      return {
        manchete: [
          manchete('Faturamento', e.faturamentoCheio.atual, e.faturamentoCheio.anterior, brl, 'valor'),
          motos,
          manchete('Faturamento líquido', kpis.faturamento, kpisAnt.faturamento, brl, null),
        ],
        indicadores,
      }
    }
    return {
      manchete: [
        manchete('Total de vendas', kpis.faturamento, kpisAnt.faturamento, brl, 'valor'),
        motos,
        manchete('Comissão', kpis.faturamento * COMISSAO_PADRAO, kpisAnt.faturamento * COMISSAO_PADRAO, brl, null),
      ],
      indicadores,
    }
  }

  const admin = ADMINS.includes(e.papel)
  const indicadores: Indicador[] = [{ rotulo: 'Showroom', valor: plural(kpis.estoque, 'moto', 'motos'), alerta: false }]
  if (admin) indicadores.push({ rotulo: 'Valor em showroom', valor: brl(kpis.valorEstoque), alerta: false })
  indicadores.push(
    { rotulo: 'Transferências pendentes', valor: qtd(kpis.transferenciasPendentes), alerta: false },
    { rotulo: 'Garantias ativas', valor: qtd(kpis.garantiasAtivas), alerta: false },
    { rotulo: 'OS abertas', valor: qtd(kpis.osAbertas), alerta: false },
  )
  if (!e.ocultaFaturamento) {
    indicadores.push(
      { rotulo: 'OS · serviços', valor: brl(e.faturamentoOS.servicos), alerta: false },
      { rotulo: 'OS · peças', valor: brl(e.faturamentoOS.pecas), alerta: false },
    )
  }
  if (admin) {
    const n = e.conciliacaoPendentes
    indicadores.push({ rotulo: 'Conciliação cartão', valor: n > 0 ? plural(n, 'pendente', 'pendentes') : 'Em dia', alerta: n > 0, href: '/conciliacao' })
  }
  // O % de desconto é sobre o faturamento: sai junto com ele.
  if (e.descontos && !e.ocultaFaturamento) indicadores.push(indicadorDesconto(e.descontos, kpis.faturamento))
  if (e.ocultaFaturamento) {
    return { manchete: [manchete('Motos vendidas', kpis.totalVendas, kpisAnt.totalVendas, qtd, 'quantidade')], indicadores }
  }
  return {
    manchete: [
      manchete('Faturamento', kpis.faturamento, kpisAnt.faturamento, brl, 'valor'),
      manchete('Motos vendidas', kpis.totalVendas, kpisAnt.totalVendas, qtd, 'quantidade'),
      e.liquidoDoVendedor
        ? manchete('Faturamento líquido', e.liquidoDoVendedor.atual, e.liquidoDoVendedor.anterior, brl, null)
        : manchete('Ticket médio', ticket(kpis), ticket(kpisAnt), brl, null),
    ],
    indicadores,
  }
}

// Trio da forma 2 sem sparkline (decisão do Luis, protótipo B2).
const semSerie = (m: Manchete): Manchete => ({ ...m, serie: null })

// Forma 2 (#512): o card Comissão e a faixa com a conta. Sem regra e fora de um período de um mês só têm texto próprio, nunca zero.
export const TEXTO_SEM_REGRA = 'Sem regra'
const TEXTO_POR_MES = 'Por mês'
const NOTA_SEM_REGRA = 'Sem regra de comissão de moto própria neste mês.'
const NOTA_POR_MES = 'A comissão é calculada por mês, como na Folha.'
// Forma 1 (#516): a comissão sai do cheio das motos, então a taxa do cartão não sai dela.
const NOTA_NAO_DESCONTA_TAXA = 'Não desconta taxa de cartão'

// Card e texto da comissão: os mesmos nas duas formas (um componente só).
const textoDaComissao = (v: ResultadoComissao): string =>
  v.situacao === 'valor' ? brl(v.comissao ?? 0) : v.situacao === 'por_mes' ? TEXTO_POR_MES : TEXTO_SEM_REGRA
const notaDaComissao = (v: ResultadoComissao): string | null =>
  v.situacao === 'por_mes' ? NOTA_POR_MES : v.situacao === 'sem_regra' ? NOTA_SEM_REGRA : null
const percentualDaFaixa = (percentual: number | null): string =>
  percentual === null ? TEXTO_SEM_REGRA : `${fmtPercentual(String(percentual))}%`

// Variação só com comissão do mês anterior (mesmo período): sem ela, não há comparação, e não é zero.
// `estimada` marca o card só quando há um valor para marcar ("Sem regra" não é estimado).
function cardDaComissao(v: ResultadoComissao, mesAnterior: string, estimada = false): Manchete {
  const comVariacao = v.situacao === 'valor' && v.comissaoAnt !== null
  return {
    rotulo: 'Comissão',
    valor: textoDaComissao(v),
    variacao: comVariacao ? variacao(v.comissao ?? 0, v.comissaoAnt ?? 0) : null,
    anterior: comVariacao ? brl(v.comissaoAnt ?? 0) : '',
    comparacao: comVariacao ? textoMesmoPeriodo(mesAnterior) : undefined,
    serie: null,
    destaque: true,
    ...(estimada && v.situacao === 'valor' ? { estimada: true } : {}),
  }
}

const semEstimativa: EstimativaDoPeriodo = { desconto: 0, vendasPendentes: 0, semTaxa: [] }

// Base líquida da comissão da forma 2: o líquido do painel menos a taxa estimada. É a mesma do card e a do simulador.
export const liquidoDaComissaoForma2 = (faturamento: number, desconto: number): number => centavos(faturamento - desconto)

// Forma 2 (#512, #513): o líquido da comissão é o líquido do painel menos a taxa estimada das vendas pendentes,
// no período e no mesmo período do mês anterior (a base do card, `baseMesAnt`).
function montarComissaoForma2(
  kpis: KPIs, c: ComissaoDaForma,
  estimativa: { atual: EstimativaDoPeriodo; anterior: EstimativaDoPeriodo } = { atual: semEstimativa, anterior: semEstimativa },
): { card: Manchete; faixa: FaixaComissao } {
  const { atual, anterior } = estimativa
  const liquido = liquidoDaComissaoForma2(kpis.faturamento, atual.desconto)
  const v = calcularComissaoForma2({
    liquido, liquidoAnt: centavos(c.baseMesAnt - anterior.desconto), cheio: c.cheio.atual,
    percentual: c.percentual, percentualAnt: c.percentualAnt, dentroDoMes: c.dentroDoMes,
  })
  const estimada = atual.vendasPendentes > 0
  const marca = estimada ? { estimada: true } : {}
  return {
    card: cardDaComissao(v, c.mesAnterior, estimada),
    faixa: {
      itens: [
        { rotulo: 'Faturamento líquido', valor: brl(liquido), ...marca },
        { rotulo: 'Taxas de cartão', valor: brl(v.taxas), ...marca },
        { rotulo: 'Percentual da regra', valor: percentualDaFaixa(c.percentual) },
        { rotulo: 'Comissão', valor: textoDaComissao(v), destaque: true, ...(estimada && v.situacao === 'valor' ? { estimada: true } : {}) },
      ],
      nota: [notaDaComissao(v), estimada ? notaDaEstimativa(atual) : null].filter(Boolean).join(' ') || null,
    },
  }
}

// Forma 1 (#516): venda zero com regra vale R$ 0,00 e o percentual; sem regra, "Sem regra".
function montarComissaoForma1(c: ComissaoDaForma):{ card: Manchete; faixa: FaixaComissao } {
  const v = comissaoSobre({
    base: c.cheio.atual, baseAnt: c.baseMesAnt, percentual: c.percentual, percentualAnt: c.percentualAnt, dentroDoMes: c.dentroDoMes,
  })
  return {
    card: cardDaComissao(v, c.mesAnterior),
    faixa: {
      itens: [
        { rotulo: 'Valor cheio das motos', valor: brl(c.cheio.atual) },
        { rotulo: 'Percentual da regra', valor: percentualDaFaixa(c.percentual) },
        { rotulo: 'Comissão', valor: textoDaComissao(v), destaque: true },
      ],
      nota: v.situacao === 'valor' ? NOTA_NAO_DESCONTA_TAXA : notaDaComissao(v),
    },
  }
}

// Qual painel o usuário vê (#444). É o do vendedor (faixa de vendedor e card da meta própria) quando ele vende e a
// tela é dele: sem filtro de vendedor ou com o próprio. Com outro vendedor escolhido, vale a visão padrão do sócio.
export type VisaoPainel = 'vendedor' | 'padrao'
// Sócio (admin) com papel extra vendedor: só o próprio nome no filtro abre a visão do vendedor; sem filtro, é o grupo.
export function visaoDoPainel({ isVendedor, isAdmin, filtroVendedor, usuarioId }: { isVendedor: boolean; isAdmin: boolean; filtroVendedor?: string; usuarioId: string }): VisaoPainel {
  if (!isVendedor) return 'padrao'
  const proprio = filtroVendedor === usuarioId
  if (isAdmin) return proprio ? 'vendedor' : 'padrao'
  return !filtroVendedor || proprio ? 'vendedor' : 'padrao'
}

// Uma decisão para a página inteira (#469): as seções recebem o `vendedorNaTela` daqui, nunca o papel direto.
// Sócio com papel extra vendedor e outro vendedor escolhido fica como sócio em todas elas.
export function escopoDaTela({ isVendedor, isAdmin, isAuxAdm, filtroVendedor, usuarioId }: { isVendedor: boolean; isAdmin: boolean; isAuxAdm: boolean; filtroVendedor?: string; usuarioId: string }) {
  const visao = visaoDoPainel({ isVendedor, isAdmin, filtroVendedor, usuarioId })
  const vendedorNaTela = visao === 'vendedor'
  return { visao, vendedorNaTela, atencao: vendedorNaTela || isAdmin || isAuxAdm }
}

// Tendência da manchete (#469): a mesma base do número ao lado. Com o faturamento cheio, a bruta; a líquida
// só entra no vendedor sem meta, que mostra o líquido; sem vendedor (liquida nula), vale a bruta.
export function serieDaTendencia<T>({ comCheio, bruta, liquida }: { comCheio: boolean; bruta: T | null; liquida: T | null }): T | null {
  return comCheio ? bruta : (liquida ?? bruta)
}
