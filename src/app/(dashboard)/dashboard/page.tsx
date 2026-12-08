import { Suspense, cache } from 'react'
import { hojeBrt, primeiroDiaDoMesBrt } from '@/lib/data-venda'
import { db } from '@/lib/db'
import { usuarios, premiacaoFaixas, funcionariosConfig, vendas } from '@/lib/db/schema'
import { eq, or, sql, count, lt, inArray } from 'drizzle-orm'
import { getUsuarioLogado, temPapel } from '@/lib/auth'
import { CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO } from '@/lib/liberacao-gradual-lista'
import { liberadaNaSessao } from '@/lib/liberacao-gradual-uso'
import { listarLojasDoGrupoAtivo, listarLojaIdsDoGrupoAtivo, getGrupoAtivo } from '@/lib/grupo'
import { contarPendenciasCartao } from '@/lib/queries/conciliacao-pendentes'
import { listarUsuariosDoGrupo } from '@/lib/usuarios-do-grupo'
import { PAPEIS_VENDE } from '@/lib/papeis-vende'
import {
  getKPIs, getVendasPorDia, getSaldoCaixaPorLoja,
  getUltimasVendas, getTransferenciasPendentes, getGarantiasProxVencimento,
  getOsAbertas, getMotoMaisVendida, getFaturamentoOS,
  getRankingVendedores, getModelosMaisVendidos,
  getPendenciasConciliacaoLoja,
} from '@/lib/queries/dashboard'
import { descontosPorVendedor, totalDescontos } from '@/lib/queries/descontos'
import { periodoAnteriorAoRegistro } from '@/lib/desconto'
import { painelAtendimento } from '@/lib/queries/atendimento'
import { getKommoStatus } from '@/lib/kommo'
import { PainelAtendimento } from './components/painel-atendimento'
import { MetaMesCards } from './components/meta-mes-cards'
import { MetaVendedorCard } from './components/meta-vendedor-card'
import { cardDoVendedorNoMes } from '@/lib/metas-individuais-card'
import { escopoDaTela, liquidoDaComissaoForma2, serieDaTendencia, type VisaoPainel } from '@/lib/dashboard-painel'
import { formaDoGrupoNoMes } from '@/lib/comissao-forma-banco'
import { comissaoDoPainelPorForma, mesDeReferencia, mesmoPeriodoNoMesAnterior, opcoesDaBaseDaForma, percentualDaComissao, temComissaoNoPainel } from '@/lib/comissao-painel'
import { formatarMes } from '@/lib/fechamento'
import { regrasDeComissaoDoUsuario } from '@/lib/comissao-painel-banco'
import { estimativaDoVendedor } from '@/lib/comissao-estimada-banco'
import { montarMetaDoMes, hojeEmBrasilia } from '@/lib/meta-vendas'
import { linhasMetaDoMes, vendidoNoDia } from '@/lib/queries/metas'
import { DashboardFiltros } from './components/dashboard-filtros'
import { PendenciasLojaCard } from './components/pendencias-loja-card'
import { Secao } from './components/painel-secoes'
import { PendenciasDocumentosCard } from './components/pendencias-documentos-card'
import { pendenciasDeVendas } from '@/lib/queries/pendencias-venda'
import { PedidosFabricaCard } from './components/pedidos-fabrica-card'
import { pedidosFabricaDoGrupo } from '@/lib/queries/pedidos-fabrica'
import { PainelIndicadores } from './components/painel-indicadores'
import { SimuladorComissaoOTE } from './components/simulador-comissao'
import { paramsDoSimulador } from '@/lib/simulador-comissao'
import { GraficoFaturamentoPorDia, GraficoAcumulado, GraficoCaixaPorLoja } from './components/charts'
import { montarSeriesFaturamento } from '@/lib/dashboard-series'
import {
  TabelaUltimasVendas, TabelaTransferenciasPendentes, TabelaGarantiasVencendo,
  TabelaOsAbertas, TabelaRankingVendedores, TabelaModelosMaisVendidos,
} from './components/tabelas-resumo'
import { SectionErrorBoundary } from './section-error-boundary'
import { proximosEventos } from '@/lib/queries/calendario'
import { ProximosEventosCard } from './components/proximos-eventos-card'
import { listarContasDoMesAction } from '../contas-pagar/actions'
import { ContasPagarCard, ContasPagarEsqueleto } from './components/contas-pagar-card'

// O botão "Atualizar" do card da fábrica roda por Server Action nesta rota, e
// ele faz login + scraping no portal, uma conta por loja. Não cabe no default.
export const maxDuration = 300

type Filtros = { dataInicio: string; dataFim: string; lojaId?: string[]; vendedorId?: string }

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`Timeout ${ms}ms`)), ms)),
  ])
}


// Manchete e gráficos leem a mesma série: o cache do render faz uma consulta só por período.
// Chave por identidade: as seções recebem o mesmo objeto `filtros`/`filtrosAnt` da página.
const vendasPorDia = cache((filtros: Filtros, liquido: boolean) =>
  getVendasPorDia(filtros, liquido ? { useLiquidoValue: true } : undefined),
)

// ── Seções async ──────────────────────────────────────────────────────────────

async function KpiSection({
  filtros, filtrosAnt, usuario, abaixoDaManchete, visao, ocultaFaturamento,
}: { filtros: Filtros; filtrosAnt: Filtros; abaixoDaManchete?: React.ReactNode; visao: VisaoPainel; ocultaFaturamento: boolean; usuario: { id: string; papel: string; papeisExtras?: string[] | null; lojaId: string | null; contaId: string | null } }) {
  const papel = usuario.papel
  const isAdmin = ADMINS.includes(papel)
  const isAuxAdm = papel === 'aux_adm'
  // Sócio com papel extra vendedor, com outro vendedor escolhido: a visão padrão (#444).
  const isVendedor = visao === 'vendedor'
  const kpiOpts = isVendedor ? { useLiquidoValue: true } : undefined
  try {
    const hoje = hojeEmBrasilia()
    // O card vem primeiro: as consultas do cheio e da série bruta só rodam quando ele aparece (#444).
    const grupoDoVendedorP = isVendedor ? getGrupoAtivo(usuario) : null
    const cardP = grupoDoVendedorP ? grupoDoVendedorP.then(g => cardDoVendedorNoMes(g.id, usuario.id, hoje.ano, hoje.mes, hoje.dia)) : Promise.resolve(null)
    // Comissão do painel (#512): a forma e a regra são do mês do período (dia 1 até o fim dentro do mês); senão, do mês de hoje.
    const periodoDaComissao = mesDeReferencia(filtros, formatarMes(hoje.ano, hoje.mes))
    // Comparação do card (#512, decisão do Luis): os mesmos dias do mês anterior, com a regra e o líquido dele.
    const mesAntDaComissao = periodoDaComissao.dentroDoMes ? mesmoPeriodoNoMesAnterior(filtros) : null
    const filtrosMesAntDaComissao = mesAntDaComissao ? { ...filtros, dataInicio: mesAntDaComissao.dataInicio, dataFim: mesAntDaComissao.dataFim } : null
    const formaP = grupoDoVendedorP
      ? grupoDoVendedorP.then(g => formaDoGrupoNoMes(g.id, periodoDaComissao.mes))
      : Promise.resolve('sem_forma' as const)
    const regrasP = formaP.then(f => (temComissaoNoPainel(f) ? regrasDeComissaoDoUsuario(usuario.id) : []))
    // Base da comparação: uma consulta, no período do mês anterior, na base da forma (ver opcoesDaBaseDaForma).
    const baseMesAntP = formaP.then(f => (temComissaoNoPainel(f) && filtrosMesAntDaComissao ? getKPIs(filtrosMesAntDaComissao, opcoesDaBaseDaForma(f)) : null))
    // Com comissão no painel, o cheio do período também aparece (1º card), com ou sem meta.
    const cheioNecessarioP = Promise.all([cardP, formaP]).then(([c, f]) => !!c || temComissaoNoPainel(f))
    // Forma 2 (#513): o desconto estimado das vendas de cartão ainda não conciliadas, no período e no mesmo período do
    // mês anterior (a base do card, como baseMesAntP).
    const estimativaP = Promise.all([grupoDoVendedorP, formaP]).then(([g, f]) => (g && f === 'forma_2' ? estimativaDoVendedor(g.id, usuario.id, filtros) : null))
    const estimativaAntP = Promise.all([grupoDoVendedorP, formaP]).then(([g, f]) => (g && f === 'forma_2' && filtrosMesAntDaComissao ? estimativaDoVendedor(g.id, usuario.id, filtrosMesAntDaComissao) : null))
    const [kpis, kpisAnt, motoMaisVendida, conciliacaoPendentes, faturamentoOS, faixasOTE, config, descontos, serieBruta, serieLiquida, cardMeta, cheio, cheioAnt, liquidoVend, liquidoVendAnt, forma, regras, baseMesAnt, estimativa, estimativaAnt] = await withTimeout(
      Promise.all([
        getKPIs(filtros, kpiOpts),
        getKPIs(filtrosAnt, kpiOpts),
        getMotoMaisVendida(filtros, { nomeOriginal: papel === 'admin_geral' }),
        isAdmin
          // Só o grupo ativo, como a tela /conciliacao: sem isso o card somava todas as Contas.
          ? getGrupoAtivo(usuario).then(g => contarPendenciasCartao(g.id))
          : Promise.resolve(0),
        (isVendedor || ocultaFaturamento) ? Promise.resolve({ servicos: 0, pecas: 0 }) : getFaturamentoOS(filtros),
        isVendedor ? getGrupoAtivo(usuario).then(g => db.select().from(premiacaoFaixas).where(eq(premiacaoFaixas.grupoId, g.id))) : Promise.resolve([]),
        isVendedor ? db.select().from(funcionariosConfig).where(eq(funcionariosConfig.usuarioId, usuario.id)).then(r => r[0]) : Promise.resolve(undefined),
        // O vendedor vê só o próprio desconto porque filtros.vendedorId já é o id dele.
        // Mecânico e afins não recebem o card.
        (isAdmin || isAuxAdm || isVendedor)
          ? totalDescontos({ ...filtros, vendedorId: filtros.vendedorId ? [filtros.vendedorId] : undefined })
          : Promise.resolve(undefined),
        // A bruta roda com o card ou fora do vendedor: é a base da tendência quando o cheio aparece.
        // Sem faturamento na tela, a série diária nem é consultada.
        ocultaFaturamento ? Promise.resolve(null) : cardP.then(c => (c || !isVendedor) ? vendasPorDia(filtros, false) : null),
        // Só o vendedor tem a série líquida; sem ela, a bruta serve (sócio e admin).
        isVendedor ? vendasPorDia(filtros, true) : Promise.resolve(null),
        // Meta individual (#444): só o vendedor, com a opção do grupo ligada e meta no mês; senão, nulo.
        cardP,
        // Faixa do vendedor com meta (#444): o cheio do período, na função do KPI, só com o card.
        cheioNecessarioP.then(c => c ? getKPIs(filtros) : null),
        cheioNecessarioP.then(c => c ? getKPIs(filtrosAnt) : null),
        // Sócio com um vendedor escolhido: o líquido dele (base da comissão), no lugar do ticket médio.
        !isVendedor && filtros.vendedorId ? getKPIs(filtros, { useLiquidoValue: true }) : Promise.resolve(null),
        !isVendedor && filtros.vendedorId ? getKPIs(filtrosAnt, { useLiquidoValue: true }) : Promise.resolve(null),
        formaP,
        regrasP,
        baseMesAntP,
        estimativaP,
        estimativaAntP,
      ]),
      25000,
    )
    const comissaoPercentual = config ? parseFloat(config.comissaoPercentual) : 0.5
    const percentualMes = percentualDaComissao(regras, papel, periodoDaComissao.mes)
    // Simulador (#515): a forma e a opção ligada do grupo; a base do slider é a do card Comissão.
    const grupoVendedor = grupoDoVendedorP ? await grupoDoVendedorP : null
    // Um valor só para o simulador e para o card Premiação OTE (#559).
    const simuladorLigado = grupoVendedor?.simuladorComissaoLigado ?? false
    const simulador = paramsDoSimulador({
      isVendedor, ligado: simuladorLigado, forma,
      cheio: cheio?.faturamento ?? 0, liquido: liquidoDaComissaoForma2(kpis.faturamento, estimativa?.desconto ?? 0), regra: percentualMes, doCadastro: comissaoPercentual,
    })
    const faturamentoCheio = cardMeta && cheio && cheioAnt ? { atual: cheio.faturamento, anterior: cheioAnt.faturamento } : undefined
    const comissao = comissaoDoPainelPorForma(forma, cheio && cheioAnt
      ? {
          cheio: { atual: cheio.faturamento, anterior: cheioAnt.faturamento },
          percentual: percentualMes,
          mesAnterior: mesAntDaComissao?.mes ?? periodoDaComissao.mes,
          percentualAnt: mesAntDaComissao ? percentualDaComissao(regras, papel, mesAntDaComissao.mes) : null,
          baseMesAnt: baseMesAnt?.faturamento ?? 0,
          dentroDoMes: periodoDaComissao.dentroDoMes,
        }
      : null)
    const serieDia = serieDaTendencia({ comCheio: !!faturamentoCheio, bruta: serieBruta, liquida: serieLiquida })
    return (
      <>
        <PainelIndicadores
          entrada={{
            kpis, kpisAnt, papel, isVendedor, motoMaisVendida, conciliacaoPendentes, faturamentoOS, faixasOTE, descontos,
            simuladorLigado,
            ocultaFaturamento,
            faturamentoCheio,
            liquidoDoVendedor: liquidoVend && liquidoVendAnt ? { atual: liquidoVend.faturamento, anterior: liquidoVendAnt.faturamento } : undefined,
            estimativaComissao: estimativa ? { atual: estimativa, anterior: estimativaAnt ?? { desconto: 0, vendasPendentes: 0, semTaxa: [] } } : undefined,
            ...comissao,
          }}
          serieDia={serieDia ?? undefined}
          abaixoDaManchete={cardMeta ? (
            <>
              <MetaVendedorCard card={cardMeta} rotuloMes={MESES[hoje.mes - 1].toLowerCase()} />
              {abaixoDaManchete}
            </>
          ) : abaixoDaManchete}
        />
        {simulador && <SimuladorComissaoOTE faixas={faixasOTE} {...simulador} />}
      </>
    )
  } catch (e) {
    console.error('[KpiSection] erro:', e)
    throw e
  }
}

// Quem paga a fábrica é o administrativo: admin, sócio e aux_adm. O card é por
// GRUPO (cada bandeira tem suas contas no portal), não por loja do usuário.
async function PedidosFabricaSection({
  usuario,
}: {
  usuario: { papel: string; lojaId: string | null; contaId: string | null }
}) {
  try {
    const grupo = await getGrupoAtivo(usuario)
    const dados = await pedidosFabricaDoGrupo(grupo.id)
    return <PedidosFabricaCard dados={dados} />
  } catch (e) {
    console.error('[PedidosFabricaSection] erro:', e)
    throw e
  }
}

async function PendenciasSection({ lojaId }: { lojaId: string }) {
  const desde = new Date()
  desde.setDate(desde.getDate() - 30)
  try {
    const pendencias = await getPendenciasConciliacaoLoja(lojaId, desde)
    return <PendenciasLojaCard {...pendencias} />
  } catch (e) {
    console.error('[PendenciasSection] erro:', e)
    throw e
  }
}

// Contrato, checklist, NF e conciliação das vendas desde que a regra entrou no ar.
// Não recebe `filtros` de propósito: o período é sempre desde INICIO_REGRA_DOCUMENTOS,
// senão a pendência de agosto sumiria da tela em setembro sem ninguém resolver.
async function PendenciasDocumentosSection({
  usuario, isVendedor, isAdmin,
}: {
  usuario: { id: string; papel: string; lojaId: string | null; gruposAcesso: string[] | null; contaId: string | null }
  isVendedor: boolean
  isAdmin: boolean
}) {
  try {
    const lojaIds = isAdmin
      ? await listarLojaIdsDoGrupoAtivo(usuario)
      : (usuario.lojaId ? [usuario.lojaId] : [])
    // Vendedor vê só as próprias vendas; admin e aux_adm cobram o time inteiro.
    const dados = await pendenciasDeVendas({
      lojaIds,
      vendedorId: isVendedor ? usuario.id : undefined,
    })
    return <PendenciasDocumentosCard dados={dados} modo={isVendedor ? 'vendedor' : 'gestao'} />
  } catch (e) {
    console.error('[PendenciasDocumentosSection] erro:', e)
    throw e
  }
}

async function GraficosSection({
  filtros, filtrosAnt, isAdmin, isVendedor, ocultaFaturamento,
}: { filtros: Filtros; filtrosAnt: Filtros; isAdmin: boolean; isVendedor: boolean; ocultaFaturamento: boolean }) {
  // Os dois gráficos são o faturamento por dia: sem liberar a série, ela não sai do servidor.
  if (ocultaFaturamento) return null
  let vendasDia: Awaited<ReturnType<typeof getVendasPorDia>>,
      vendasDiaAnt: Awaited<ReturnType<typeof getVendasPorDia>>,
      saldoCaixaLoja: Awaited<ReturnType<typeof getSaldoCaixaPorLoja>>
  try {
    ;[vendasDia, vendasDiaAnt, saldoCaixaLoja] = await withTimeout(
      Promise.all([
        // Mesma base (bruta ou líquida) da manchete, para o gráfico bater com o número de cima.
        vendasPorDia(filtros, isVendedor),
        vendasPorDia(filtrosAnt, isVendedor),
        isAdmin ? getSaldoCaixaPorLoja(filtros.lojaId) : Promise.resolve([] as Awaited<ReturnType<typeof getSaldoCaixaPorLoja>>),
      ]),
      25000,
    )
  } catch (e) {
    console.error('[GraficosSection] erro:', e)
    throw e
  }
  const serie = montarSeriesFaturamento(
    { inicio: filtros.dataInicio, fim: filtros.dataFim, inicioAnterior: filtrosAnt.dataInicio },
    vendasDia, vendasDiaAnt,
  )
  return (
    <>
      {/* "Showroom por loja" oculto para a apresentação de 06/10/2026. */}
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <GraficoFaturamentoPorDia serie={serie} />
        <GraficoAcumulado serie={serie} />
      </div>
      {isAdmin && saldoCaixaLoja.length > 0 && <GraficoCaixaPorLoja dados={saldoCaixaLoja} />}
    </>
  )
}

async function RankingSection({
  filtros, filtrosRanking, podeVerTodosDescontos, vendedorAtualId, nomeOriginal, ocultaFaturamento,
}: {
  filtros: Filtros
  nomeOriginal: boolean
  filtrosRanking: { dataInicio: string; dataFim: string; lojaId?: string[] }
  podeVerTodosDescontos: boolean
  vendedorAtualId?: string
  ocultaFaturamento: boolean
}) {
  let rankingVendedores: Awaited<ReturnType<typeof getRankingVendedores>>,
      modelosMaisVendidos: Awaited<ReturnType<typeof getModelosMaisVendidos>>,
      descontos: Awaited<ReturnType<typeof descontosPorVendedor>>
  try {
    ;[rankingVendedores, modelosMaisVendidos, descontos] = await withTimeout(
      Promise.all([
        // O vendedor vê a base da comissão, como no KPI e no simulador (#93).
        getRankingVendedores(filtrosRanking, { baseDaComissao: vendedorAtualId !== undefined }),
        getModelosMaisVendidos(filtros, { nomeOriginal, baseDaComissao: vendedorAtualId !== undefined }),
        // Quem não pode ver o desconto dos colegas recebe só a própria linha —
        // a query já filtra por vendedor, então o dado nem chega ao cliente.
        descontosPorVendedor({
          ...filtrosRanking,
          vendedorId: podeVerTodosDescontos ? undefined : (vendedorAtualId ? [vendedorAtualId] : []),
        }),
      ]),
      25000,
    )
  } catch (e) {
    console.error('[RankingSection] erro:', e)
    throw e
  }
  const descontosRanking = {
    porVendedor: new Map(descontos.map(d => [d.vendedorId, d])),
    periodoSemRegistro: periodoAnteriorAoRegistro(filtrosRanking.dataInicio),
  }
  return (
    // O ranking tem até 7 colunas (descontos): lado a lado só a partir de telas bem largas.
    <div className="grid grid-cols-1 gap-8 xl:grid-cols-[2fr_3fr]">
      {/* "Ranking de lojas" oculto para a apresentação de 06/10/2026. */}
      <TabelaModelosMaisVendidos modelos={modelosMaisVendidos} semFaturamento={ocultaFaturamento} />
      <TabelaRankingVendedores ranking={rankingVendedores} vendedorAtualId={vendedorAtualId} descontos={descontosRanking} semFaturamento={ocultaFaturamento} />
    </div>
  )
}

async function TabelasSection({
  filtros, lojaId, mecanicoId, isVendedor, ocultaFaturamento,
}: { filtros: Filtros; lojaId?: string[]; mecanicoId?: string; isVendedor: boolean; ocultaFaturamento: boolean }) {
  let ultimasVendas: Awaited<ReturnType<typeof getUltimasVendas>>,
      transfPendentes: Awaited<ReturnType<typeof getTransferenciasPendentes>>,
      garantiasVencendo: Awaited<ReturnType<typeof getGarantiasProxVencimento>>,
      osAbertas: Awaited<ReturnType<typeof getOsAbertas>>
  try {
    ;[ultimasVendas, transfPendentes, garantiasVencendo, osAbertas] = await withTimeout(
      Promise.all([
        getUltimasVendas(filtros, 5, { baseDaComissao: isVendedor }),
        getTransferenciasPendentes(lojaId),
        isVendedor ? Promise.resolve([] as Awaited<ReturnType<typeof getGarantiasProxVencimento>>) : getGarantiasProxVencimento(lojaId),
        isVendedor ? Promise.resolve([] as Awaited<ReturnType<typeof getOsAbertas>>) : getOsAbertas(lojaId, mecanicoId),
      ]),
      25000,
    )
  } catch (e) {
    console.error('[TabelasSection] erro:', e)
    throw e
  }
  return (
    <>
      {/* Últimas vendas tem 6 colunas: na largura toda. As outras cabem em pares. */}
      <TabelaUltimasVendas vendas={ultimasVendas} semValor={ocultaFaturamento} />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <TabelaTransferenciasPendentes transferencias={transfPendentes} />
        {!isVendedor && <TabelaGarantiasVencendo garantias={garantiasVencendo} />}
        {!isVendedor && <TabelaOsAbertas ordens={osAbertas} />}
      </div>
    </>
  )
}

// ── Skeletons ─────────────────────────────────────────────────────────────────

function KpiSkeleton() {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="bg-card border rounded-lg p-4 space-y-2">
          <div className="h-3 w-24 bg-muted rounded" />
          <div className="h-7 w-20 bg-muted rounded" />
          <div className="h-3 w-16 bg-muted rounded" />
        </div>
      ))}
    </div>
  )
}

function SectionSkeleton({ rows = 1 }: { rows?: number }) {
  return (
    <div className="animate-pulse space-y-4">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="bg-card border rounded-lg h-48" />
      ))}
    </div>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const ADMINS = ['admin_geral', 'admin_socio']

// Meta de faturamento do mês, por loja da bandeira ativa, com projeção de
// fechamento no ritmo atual. Sempre o mês corrente, independente do filtro de
// período do dashboard: meta é do mês, não do intervalo que o usuário escolheu
// olhar. Sem meta cadastrada em /admin/metas, a seção inteira não aparece.
async function MetaSection({ usuario }: { usuario: { id: string; papel: string; lojaId: string | null; gruposAcesso: string[] | null; contaId: string | null } }) {
  const grupo = await getGrupoAtivo(usuario)
  const lojaIds = await listarLojaIdsDoGrupoAtivo(usuario)
  if (lojaIds.length === 0) return null

  const { ano, mes, dia } = hojeEmBrasilia()
  const [linhas, hoje] = await Promise.all([
    linhasMetaDoMes(lojaIds, ano, mes),
    vendidoNoDia(lojaIds, ano, mes, dia),
  ])

  const meta = montarMetaDoMes({ linhas, ano, mes, dia })
  if (!meta) return null

  return <MetaMesCards meta={meta} grupoNome={grupo.nome} vendidoHoje={hoje} />
}

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']

// Atendimento (Kommo): cards de desempenho. Só lê o cache, não sincroniza.
// Vendedor vê os próprios números e a posição dele no ranking do grupo;
// admin/aux_adm veem o consolidado das lojas filtradas.
//
// A lista vermelha de leads críticos saiu do dashboard em 01/09/2026 (pedido do
// Cesar): com mais de mil leads na fila ela virou um banner permanente, que ocupava
// o topo da tela sem ninguém agir sobre ele. A contagem continua no card "Leads
// críticos" do painel, e o detalhe lead a lead vive em /atendimento.
async function AtendimentoSection({
  usuario, dataInicio, dataFim, usuarioId, lojaIdsFiltro,
}: {
  usuario: { id: string; papel: string; lojaId: string | null; gruposAcesso: string[] | null; contaId: string | null }
  dataInicio: string
  dataFim: string
  usuarioId?: string
  lojaIdsFiltro?: string[]
}) {
  const status = await getKommoStatus()
  if (!status.conectado) return null

  const lojaIds = lojaIdsFiltro ?? await listarLojaIdsDoGrupoAtivo(usuario)
  const inicio = new Date(dataInicio + 'T00:00:00')
  const fim = new Date(dataFim + 'T23:59:59')
  const painel = await painelAtendimento({ lojaIds, inicio, fim, deStr: dataInicio, ateStr: dataFim, usuarioId })
  if (!painel) return null

  return <PainelAtendimento cards={painel.cards} mes={MESES[inicio.getMonth()]} />
}

// Contas a pagar do mês. Materializa as ocorrências antes de ler (mesma função da
// tela do módulo), então uma conta recorrente aparece aqui sem ninguém precisar
// abrir /contas-pagar naquele mês. Recebe a consulta já disparada pela página: ela
// roda a base automática da folha inteira e não pode esperar os indicadores terminarem.
async function ContasPagarSection({ contas, hoje }: { contas: ReturnType<typeof listarContasDoMesAction>; hoje: string }) {
  const { doMes, atrasadas } = await contas
  return <ContasPagarCard doMes={doMes} atrasadas={atrasadas} hoje={hoje} />
}

// Próximos eventos do calendário de gestão, respeitando a visibilidade de cada um.
async function ProximosEventosSection({ usuario }: { usuario: Awaited<ReturnType<typeof getUsuarioLogado>> }) {
  const eventos = await proximosEventos(usuario, 14)
  return <ProximosEventosCard eventos={eventos} />
}

// Período de comparação: mesma duração do período selecionado, terminando um dia antes dele.
function periodoAnterior(dataInicio: string, dataFim: string) {
  const inicio = new Date(dataInicio + 'T00:00:00')
  const fim = new Date(dataFim + 'T00:00:00')
  const duracaoMs = fim.getTime() - inicio.getTime()
  const fimAnterior = new Date(inicio.getTime() - 24 * 60 * 60 * 1000)
  const inicioAnterior = new Date(fimAnterior.getTime() - duracaoMs)
  return {
    inicio: inicioAnterior.toISOString().substring(0, 10),
    fim: fimAnterior.toISOString().substring(0, 10),
  }
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ de?: string; ate?: string; loja?: string; vendedor?: string }>
}) {
  const params = await searchParams
  const usuario = await getUsuarioLogado()
  const isAdmin = ADMINS.includes(usuario.papel)
  const hoje = hojeBrt()
  const contasDoMes = isAdmin ? listarContasDoMesAction(hoje.slice(0, 7)) : null
  // Se os indicadores falharem antes de a seção montar, ninguém espera esta promessa.
  contasDoMes?.catch(() => {})
  const isVendedor = temPapel(usuario, 'vendedor')
  const isAuxAdm = usuario.papel === 'aux_adm'
  // Liberação gradual (ADR-0022): o mecânico de um grupo liberado não recebe o faturamento da loja no painel.
  const ocultaFaturamento = usuario.papel === 'mecanico' && await liberadaNaSessao(usuario, CHAVE_DASHBOARD_MECANICO_SEM_FATURAMENTO)

  const deDefault = primeiroDiaDoMesBrt()
  const ateDefault = hoje
  const dataInicio = params.de ?? deDefault
  const dataFim = params.ate ?? ateDefault
  const { inicio: dataInicioAnt, fim: dataFimAnt } = periodoAnterior(dataInicio, dataFim)

  const lojaIdsGrupo = isAdmin ? await listarLojaIdsDoGrupoAtivo(usuario) : []
  const lojaIdsPermitidos = isAdmin ? lojaIdsGrupo : (usuario.lojaId ? [usuario.lojaId] : [])
  const lojaIds: string[] = params.loja && lojaIdsPermitidos.includes(params.loja)
    ? [params.loja]
    : lojaIdsPermitidos

  // Quem vende e está na própria tela vê a visão do vendedor; sócio sem filtro ou com outro vendedor vê a padrão (#469).
  const { visao, vendedorNaTela, atencao } = escopoDaTela({ isVendedor, isAdmin, isAuxAdm, filtroVendedor: isAdmin ? params.vendedor : usuario.id, usuarioId: usuario.id })
  const filtros: Filtros = {
    dataInicio,
    dataFim,
    // Admin sempre recebe o array concreto (mesmo vazio, quando o grupo ativo não tem lojas) para
    // que os filtros das queries apliquem "inArray([])" e não vazem dados de outros grupos.
    // Não-admin sem loja associada (caso legado/defensivo) preserva undefined = sem filtro.
    lojaId: (isAdmin || usuario.lojaId) ? lojaIds : undefined,
    vendedorId: visao === 'vendedor' ? usuario.id : (isAdmin ? params.vendedor : undefined),
  }

  const filtrosAnt: Filtros = {
    dataInicio: dataInicioAnt,
    dataFim: dataFimAnt,
    lojaId: filtros.lojaId,
    vendedorId: filtros.vendedorId,
  }

  const filtrosRanking = { dataInicio, dataFim, lojaId: filtros.lojaId }
  const mecanicoId = usuario.papel === 'mecanico' ? usuario.id : undefined
  const filtroKey = `${dataInicio}_${dataFim}-${lojaIds.join(',')}-${filtros.vendedorId ?? ''}`

  const [lojasOpts, vendedoresOpts] = await withTimeout(
    Promise.all([listarLojasDoGrupoAtivo(usuario), getGrupoAtivo(usuario).then(g => listarUsuariosDoGrupo(g.id, { papeis: PAPEIS_VENDE }))]),
    8000,
  )

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground text-sm">
            {!isAdmin && usuario.lojaId
              ? `Resumo da loja`
              : 'Resumo da operação'}
          </p>
        </div>
        <DashboardFiltros
          lojas={lojasOpts}
          vendedores={vendedoresOpts}
          isAdmin={isAdmin}
          lojaUsuarioId={usuario.lojaId}
          deDefault={deDefault}
          ateDefault={ateDefault}
        />
      </div>

      <SectionErrorBoundary key={`kpi-${filtroKey}`} label="os KPIs">
        <Suspense fallback={<KpiSkeleton />}>
          <KpiSection
            filtros={filtros}
            filtrosAnt={filtrosAnt}
            usuario={usuario}
            visao={visao}
            ocultaFaturamento={ocultaFaturamento}
            // Logo abaixo da manchete: é a primeira coisa que o Cesar quer ver ao abrir.
            abaixoDaManchete={contasDoMes && (
              <SectionErrorBoundary label="as contas a pagar">
                <Suspense fallback={<ContasPagarEsqueleto />}>
                  <ContasPagarSection contas={contasDoMes} hoje={hoje} />
                </Suspense>
              </SectionErrorBoundary>
            )}
          />
        </Suspense>
      </SectionErrorBoundary>
      {/* Requer atenção (#281): pendências à esquerda, fábrica à direita; cada bloco carrega sozinho. */}
      {atencao && (
        <Secao titulo="Requer atenção" escondeVazia>
          <div className="grid gap-x-8 lg:grid-cols-[3fr_2fr]">
            <div className="min-w-0">
              {isAuxAdm && usuario.lojaId && (
                <SectionErrorBoundary label="as pendências da loja">
                  <Suspense fallback={null}>
                    <PendenciasSection lojaId={usuario.lojaId} />
                  </Suspense>
                </SectionErrorBoundary>
              )}
              <SectionErrorBoundary label="as pendências de contrato e checklist">
                <Suspense fallback={null}>
                  <PendenciasDocumentosSection usuario={usuario} isVendedor={vendedorNaTela} isAdmin={isAdmin} />
                </Suspense>
              </SectionErrorBoundary>
            </div>
            <div className="min-w-0">
              {(isAdmin || isAuxAdm) && (
                <SectionErrorBoundary label="os pedidos da fábrica">
                  <Suspense fallback={null}>
                    <PedidosFabricaSection usuario={usuario} />
                  </Suspense>
                </SectionErrorBoundary>
              )}
            </div>
          </div>
        </Secao>
      )}

      {/* aux_adm entra junto: é quem cadastra a meta em /admin/metas e cobra a loja —
          não faz sentido preencher o alvo e não enxergar o placar. */}
      {(isAdmin || isAuxAdm) && (
        <SectionErrorBoundary label="a meta do mês">
          <Suspense fallback={null}>
            <MetaSection usuario={usuario} />
          </Suspense>
        </SectionErrorBoundary>
      )}

      <SectionErrorBoundary label="os próximos eventos">
        <Suspense fallback={null}>
          <ProximosEventosSection usuario={usuario} />
        </Suspense>
      </SectionErrorBoundary>

      <SectionErrorBoundary key={`graficos-${filtroKey}`} label="os gráficos">
        <Suspense fallback={<SectionSkeleton rows={2} />}>
          <GraficosSection filtros={filtros} filtrosAnt={filtrosAnt} isAdmin={isAdmin} isVendedor={vendedorNaTela} ocultaFaturamento={ocultaFaturamento} />
        </Suspense>
      </SectionErrorBoundary>

      <SectionErrorBoundary key={`ranking-${filtroKey}`} label="o ranking">
        <Suspense fallback={<SectionSkeleton rows={2} />}>
          <RankingSection
            filtros={filtros}
            nomeOriginal={usuario.papel === 'admin_geral'}
            filtrosRanking={filtrosRanking}
            podeVerTodosDescontos={isAdmin || isAuxAdm}
            vendedorAtualId={vendedorNaTela ? usuario.id : undefined}
            ocultaFaturamento={ocultaFaturamento}
          />
        </Suspense>
      </SectionErrorBoundary>

      <SectionErrorBoundary key={`tabelas-${filtroKey}`} label="as tabelas">
        <Suspense fallback={<SectionSkeleton rows={2} />}>
          <TabelasSection filtros={filtros} lojaId={filtros.lojaId} mecanicoId={mecanicoId} isVendedor={vendedorNaTela} ocultaFaturamento={ocultaFaturamento} />
        </Suspense>
      </SectionErrorBoundary>
    </div>
  )
}
