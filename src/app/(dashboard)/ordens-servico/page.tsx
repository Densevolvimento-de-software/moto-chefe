import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { listarTodasOS, mecanicosComOSNasLojas } from '@/lib/queries/ordens-servico'
import { getGrupoAtivo, listarGruposVisiveis, listarLojasDaVisao, listarLojasDoGrupoAtivo } from '@/lib/grupo'
import { listarPessoasSemRotuloDaVisao, listarUsuariosDoGrupo } from '@/lib/usuarios-do-grupo'
import { listaDoParametro } from '@/lib/vendas-relatorio'
import { lojasDaListaDeOS, lojasDosMecanicosDoFiltro, temFiltroDeLoja } from '@/lib/os-escopo-do-filtro'
import { primeiroDiaDoMesBrt } from '@/lib/data-venda'
import { filtroDeLoja } from '@/lib/lojas-dos-grupos-visiveis'
import { escolhidasDaLista } from '@/lib/escolha-na-lista'
import { atribuidosComGrupo, listaDeMecanicosDoFiltro, mecanicosDasLojas } from '@/lib/mecanicos-das-lojas'
import { OSLista } from './components/os-lista'
import { STATUS_OS } from './status-os'
import { Kpi } from '@/components/kpi'
import { AbrirOSDialog } from './components/abrir-os-dialog'
import { OSFiltros } from './components/os-filtros'
import { calcStatusMultiPagamento, pagamentosEfetivosOS } from '@/lib/conciliacao-status'
import { TIPO_PAGAMENTO_CUPOM } from '@/lib/cupom-revisao'

export default async function OrdensServicoPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; loja?: string; de?: string; ate?: string; mecanico?: string }>
}) {
  const params  = await searchParams
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/ordens-servico')) redirect('/dashboard')

  const statusFiltro   = listaDoParametro(params.status)
  const mecanicoFiltro = listaDoParametro(params.mecanico)

  // Lojas visíveis (#475): as dos grupos que a pessoa vê; admin_geral segue o grupo ativo (visão da Conta).
  const lojasVisiveis = await listarLojasDaVisao(usuario, { incluirInativas: true })
  // admin_geral lê os grupos de todas as Contas; o filtro de loja depende do papel e de quantos grupos a pessoa vê. O rótulo do mecânico usa só os grupos da Conta do grupo ativo (abaixo).
  const gruposVisiveis = await listarGruposVisiveis(usuario)
  // Quem vê mais de um grupo, ou é sócio/admin, tem o filtro de loja com as lojas desses grupos (459, 02/12).
  const temFiltro = temFiltroDeLoja(usuario.papel, gruposVisiveis.length)
  const lojasDoFiltro = temFiltro ? lojasVisiveis : []
  // Mesma regra de Vendas (filtroDeLoja): o filtro só escolhe entre as lojas da lista; a URL fora dela cai no padrão.
  const filtroLoja = filtroDeLoja(lojasDoFiltro, lojasDoFiltro.map(l => l.id), listaDoParametro(params.loja))

  // Escopo de loja da consulta: a escolha do filtro; quem vê um grupo só fica na própria loja. Antes o não-admin caía em
  // listarOSPorLoja, que ignorava data e loja — por isso os valores não acompanhavam os filtros.
  const lojaScope = lojasDaListaDeOS(temFiltro, filtroLoja.lojaIds, usuario.lojaId ?? null)

  const dataInicio = params.de  ?? primeiroDiaDoMesBrt()
  const dataFim    = params.ate ?? undefined

  const grupo = await getGrupoAtivo(usuario)
  // Mecânico da URL vale só se estiver na lista do filtro, tudo ou nada, como a loja. A lista é a da OS: os cadastrados
  // (papel de mecânico) nas lojas dos mecânicos (abaixo), mais os atribuídos a OS das lojas que a lista de OS mostra (a OS pode
  // ter mecânico de outro grupo). O rótulo com o grupo sai das pessoas listadas. O botão e a consulta usam esta mesma escolha.
  // Mecânicos do filtro: seguem a loja escolhida; quem vê um grupo só vê o grupo inteiro.
  const lojasDosMecanicos = lojasDosMecanicosDoFiltro(temFiltro, filtroLoja.lojaIds, lojasVisiveis.map(l => l.id))
  const lojasDoEscopoDosMecanicos = lojasVisiveis.filter(l => lojasDosMecanicos.includes(l.id))
  const [mecanicosDaVisao, mecanicosComOS] = await Promise.all([
    listarPessoasSemRotuloDaVisao(usuario, { papeis: ['mecanico'] }),
    mecanicosComOSNasLojas(grupo.contaId, lojaScope),
  ])
  // admin_geral lê grupos de todas as Contas: o nome do grupo no rótulo sai só dos grupos da Conta do grupo ativo.
  const mecanicosDoFiltro = listaDeMecanicosDoFiltro(
    mecanicosDasLojas(mecanicosDaVisao, lojasDoEscopoDosMecanicos),
    atribuidosComGrupo(mecanicosComOS, gruposVisiveis.filter(g => g.contaId === grupo.contaId)),
  )
  const mecanicosEscolhidos = escolhidasDaLista(mecanicoFiltro, mecanicosDoFiltro.map(m => m.id))
  // O diálogo "Abrir OS" segue o grupo ativo: lojas e mecânicos vêm dele.
  const [recorte, mecanicosDoDialogo, lojasDoDialogo] = await Promise.all([
    listarTodasOS({ busca: params.q, lojaId: lojaScope, dataInicio, dataFim, mecanicoId: mecanicosEscolhidos }),
    listarUsuariosDoGrupo(grupo.id, { papeis: ['mecanico'] }),
    listarLojasDoGrupoAtivo(usuario),
  ])

  // O status filtra só a lista: KPIs e o número de cada botão de status olham o recorte inteiro,
  // senão marcar "Aberta" zeraria todos os outros. Cancelada vai para o fim.
  const lista = recorte
    .filter(o => statusFiltro.length === 0 || statusFiltro.includes(o.status))
    .sort((a, b) => Number(a.status === 'cancelada') - Number(b.status === 'cancelada'))

  const abertas             = recorte.filter(o => o.status === 'aberta')
  const oficina              = recorte.filter(o => o.status === 'oficina')
  const emAndamento         = recorte.filter(o => o.status === 'em_andamento')
  const finalizadas         = recorte.filter(o => o.status === 'finalizada')
  const pendentePagamento   = recorte.filter(o => o.status === 'pendente_pagamento')
  const concluidas          = recorte.filter(o => o.status === 'concluida')

  // OS cancelada não entra em faturamento nem em conciliação — o valor dela morreu junto.
  const ativas = recorte.filter(o => o.status !== 'cancelada')

  const concStats = ativas.reduce(
    (acc, o) => {
      if (o.valorTotal == null) return acc
      const pagamentos = pagamentosEfetivosOS(o.formaPagamento, o.pagamentos, o.valorTotal)
      const status = calcStatusMultiPagamento(pagamentos, o.conciliadoValor as number, o.pixConciliadoValor as number, o.valorTotal)
      if (status === 'pendente')   acc.pendente++
      if (status === 'parcial')    acc.parcial++
      if (status === 'conciliada') acc.conciliada++
      return acc
    },
    { pendente: 0, parcial: 0, conciliada: 0 },
  )

  // Gratuidades: OS fechada sem dinheiro entrar. São contadas como "conciliadas"
  // pelo calcStatus (não há o que casar no extrato), então sem este recorte o número
  // de conciliadas esconde quanto de serviço saiu de graça.
  //
  // 'gratuita' é a OS de valor zero — pagamentosEfetivosOS sintetiza esse tipo a
  // partir de formaPagamento, então OS ainda não fechada (sem forma nenhuma) fica
  // de fora, que é o certo: ela não foi dada, só não foi cobrada ainda.
  const gratuidades = ativas.reduce(
    (acc, o) => {
      const pagamentos = pagamentosEfetivosOS(o.formaPagamento, o.pagamentos, o.valorTotal)
      let ehGratuita = false
      for (const p of pagamentos) {
        const valor = Number(p.valor) || 0
        if (p.tipo === TIPO_PAGAMENTO_CUPOM) { acc.cupomQtd++;    acc.valor += valor; ehGratuita = true }
        else if (p.tipo === 'cortesia')      { acc.cortesiaQtd++; acc.valor += valor; ehGratuita = true }
        else if (p.tipo === 'gratuita')      { acc.gratuitaQtd++;                     ehGratuita = true }
      }
      // Uma OS meio cupom, meio dinheiro conta uma vez só na quantidade — o valor
      // acumulado é que diz quanto dela foi de graça.
      if (ehGratuita) acc.osQtd++
      return acc
    },
    { osQtd: 0, cupomQtd: 0, cortesiaQtd: 0, gratuitaQtd: 0, valor: 0 },
  )

  const totalServicos = ativas.reduce((s, o) => s + (parseFloat(o.valorServicos) || 0), 0)
  const totalPecas    = ativas.reduce((s, o) => s + (parseFloat(o.valorPecas)    || 0), 0)
  const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

  const contagem = Object.fromEntries(STATUS_OS.map(st => [st.value, recorte.filter(o => o.status === st.value).length]))
  const temConciliacao = concStats.pendente + concStats.parcial + concStats.conciliada + gratuidades.osQtd > 0

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Ordens de Serviço</h1>
          <p className="text-sm text-muted-foreground">Pós-venda e oficina</p>
        </div>
        <AbrirOSDialog mecanicos={mecanicosDoDialogo} lojas={lojasDoDialogo} papel={usuario.papel} lojaIdUsuario={usuario.lojaId ?? null} />
      </div>

      {/* Celular: faixa que rola para o lado, sem barra à vista. Desktop: grade (padrão de Vendas). */}
      <div className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-5 lg:gap-3 lg:overflow-visible lg:px-0 lg:pb-0 [&::-webkit-scrollbar]:hidden">
        <Kpi tom={abertas.length ? 'aviso' : 'neutro'} titulo="Abertas" valor={abertas.length} />
        <Kpi tom="neutro" titulo="Na oficina" valor={oficina.length + emAndamento.length} nota={`${oficina.length} oficina · ${emAndamento.length} em andamento`} />
        <Kpi tom={finalizadas.length + pendentePagamento.length ? 'aviso' : 'neutro'} titulo="A cobrar" valor={finalizadas.length + pendentePagamento.length} nota={`${finalizadas.length} finalizada(s) · ${pendentePagamento.length} pend. pagamento`} />
        <Kpi tom="ok" titulo="Concluídas" valor={concluidas.length} />
        <Kpi tom="neutro" titulo="Valor das OS" valor={fmt(totalServicos + totalPecas)} nota={`Serviços ${fmt(totalServicos)} · Peças ${fmt(totalPecas)} · sem canceladas`} />
        {temConciliacao && (
          <>
            <Kpi tom={concStats.pendente ? 'perigo' : 'neutro'} titulo="Conc. pendentes" valor={concStats.pendente} />
            <Kpi tom={concStats.parcial ? 'aviso' : 'neutro'} titulo="Conc. parciais" valor={concStats.parcial} />
            <Kpi tom="ok" titulo="Conciliadas" valor={concStats.conciliada} />
            {/* O valor é o que deixou de ser cobrado, não o total da OS: numa OS meio
                cupom, meio dinheiro só a parte gratuita entra aqui. */}
            <Kpi
              tom="neutro"
              titulo="Gratuidades"
              valor={gratuidades.osQtd}
              nota={`${fmt(gratuidades.valor)} não cobrados · ${gratuidades.cupomQtd} cupom · ${gratuidades.cortesiaQtd} cortesia/garantia · ${gratuidades.gratuitaQtd} gratuita`}
            />
          </>
        )}
      </div>

      <OSFiltros
        lojas={filtroLoja.opcoes}
        mecanicos={mecanicosDoFiltro}
        lojasEscolhidas={filtroLoja.escolhidas}
        mecanicosEscolhidos={mecanicosEscolhidos}
        dataInicioInicial={dataInicio}
        dataFimInicial={params.ate ?? ""}
        contagem={contagem}
      />

      <OSLista lista={lista} />
    </div>
  )
}
