import { redirect } from 'next/navigation'
import { Kpi } from '@/components/kpi'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { podeEditarVendaDaLoja } from '@/lib/acesso-registro'
import { podeForcarNoGrupo } from '@/lib/conciliacao-forcar-opcao'
import { listarLojaIdsDoGrupoAtivo, listarLojasDaVisao, podeAprovarVendaBaixoValor, podeAprovarPagamentoSensivelNoGrupoAtivo, getGrupoAtivo, contaDoGrupoAtivo } from '@/lib/grupo'
import { listarUsuariosDaVisao } from '@/lib/usuarios-do-grupo'
import { filtroDeLoja } from '@/lib/lojas-dos-grupos-visiveis'
import { PAPEIS_VENDE } from '@/lib/papeis-vende'
import { listarModelosDaConta } from '@/lib/modelos-da-conta'
import { origensPorLojaDaVisao } from '@/lib/queries/origens-venda'
import { listarPedidosPorLoja, listarTodosPedidos, listarVendas } from '@/lib/queries/vendas'
import { checklistDasVendas } from '@/lib/checklist-vendas'
import { lojasOndeVale } from '@/lib/lojas-onde-vale'
import { listarAprovacoesPendentes, listarMotosDisponiveisDasLojas } from '@/lib/queries/motos'
import { PedidoCard } from './components/pedido-card'
import { CriarPedidoDialog } from './components/criar-pedido-dialog'
import { VendasFiltros } from './components/vendas-filtros'
import { VendasTable } from './components/vendas-table'
import { AprovacoesPendentesPanel } from './components/aprovacoes-pendentes-panel'
import { VendidasSemVendaPanel } from './components/vendidas-sem-venda-panel'
import { listarMotosVendidasSemVenda } from '@/lib/motos-vendidas-sem-venda'
import type { VendaComDetalhes } from '@/lib/queries/vendas'
import { TIPOS_CARTAO, valorConciliadoManual } from '@/lib/conciliacao-status'
import { descontosDasVendas } from '@/lib/queries/descontos'
import { percentualDesconto, periodoAnteriorAoRegistro } from '@/lib/desconto'
import { podeGerirConciliacao } from '@/lib/conciliacao-papeis'
import { ehAdminDeLojas, ehAuxDoGrupoInteiro, filtrosDaLista, listaDoParametro, lojasDaListaDeVendas, podeImprimirRelatorioVendas } from '@/lib/vendas-relatorio'
import { escopoDeLojasVisiveis } from '@/lib/vendas-escopo'
import { PrintButton } from '../relatorio-fabrica/print-button'

function calcConcStats(vendas: VendaComDetalhes[]) {
  return vendas.reduce(
    (acc, v) => {
      const pgtos = (v.pagamentos ?? []) as { tipo: string; valor: number }[]
      const totalCartao  = pgtos.filter(p => TIPOS_CARTAO.has(p.tipo)).reduce((a, p) => a + (Number(p.valor) || 0), 0)
      const totalPix     = pgtos.filter(p => p.tipo === 'pix').reduce((a, p) => a + (Number(p.valor) || 0), 0)
      const totalLancado = pgtos.reduce((a, p) => a + (Number(p.valor) || 0), 0)
      const totalNecessa = totalCartao + totalPix
      const valorVenda   = Number(v.valor) || 0

      if (totalLancado < 0.01) return acc

      // pagamentos lançados não cobrem o valor total da venda → parcial
      if (totalLancado < valorVenda - 0.05) {
        acc.parcial++
        acc.valorParcial += (valorVenda - totalLancado)
        return acc
      }

      if (totalNecessa < 0.01) {
        acc.conciliada++
        return acc
      }

      // Inclui o que foi conciliado na mão, senão o KPI contradiz o badge da linha.
      const conciliado = (Number(v.conciliadoValor) || 0)
        + (Number(v.pixConciliadoValor) || 0)
        + valorConciliadoManual(v.pagamentos)
      if (conciliado < 0.01) {
        acc.pendente++
        acc.valorPendente += totalNecessa
      } else if (conciliado >= totalNecessa - 0.05) {
        acc.conciliada++
      } else {
        acc.parcial++
        acc.valorParcial += (totalNecessa - conciliado)
      }
      return acc
    },
    { pendente: 0, parcial: 0, conciliada: 0, valorPendente: 0, valorParcial: 0 }
  )
}

function fmt(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}


export default async function VendasPage({
  searchParams,
}: {
  searchParams: Promise<{ loja?: string; modelo?: string; vendedor?: string; q?: string; nf?: string; de?: string; ate?: string; conc?: string }>
}) {
  const params  = await searchParams
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/vendas')) redirect('/dashboard')
  const isAdmin = ehAdminDeLojas(usuario.papel)
  const podeConciliacao = podeGerirConciliacao(usuario.papel)

  // Lojas da visão, lidas uma vez: o escopo da lista, o filtro de loja e as origens saem daqui.
  // Quem não é admin nem aux_adm não escolhe loja: as origens dele são as da própria loja (abaixo).
  const usaVisao = isAdmin || ehAuxDoGrupoInteiro(usuario.papel)
  const lojasDaVisao = usaVisao ? await listarLojasDaVisao(usuario, { incluirInativas: true }) : []
  const grupoAtivo = await getGrupoAtivo(usuario)
  const { permitidas: lojaIdsPermitidos } = escopoDeLojasVisiveis(usuario, lojasDaVisao, grupoAtivo.id)
  // Aprovações e pagamento sensível seguem o grupo ativo (#473), não a lista de grupos visíveis.
  const lojaIdsGrupoAtivo = isAdmin ? await listarLojaIdsDoGrupoAtivo(usuario) : []
  // Filtro de loja: opções e escolha da URL saem de filtroDeLoja (só ativas; a URL só escolhe entre as opções).
  const filtroLoja = filtroDeLoja(lojasDaVisao, lojaIdsPermitidos, listaDoParametro(params.loja))
  const lojasOpts = usaVisao ? filtroLoja.opcoes : []
  // Padrão do chip sem URL: a própria loja de quem não é admin. Lista e contadores seguem a escolha do chip.
  const lojaIdPadrao = isAdmin ? null : (usuario.lojaId ?? null)
  const lojasDaLista = lojasDaListaDeVendas(filtroLoja.escolhidas, lojaIdPadrao, filtroLoja.lojaIds)

  // Origem da venda: cada linha recebe o catálogo do grupo da SUA loja (a gravação confere contra a loja da moto).
  const podeForcar = await podeForcarNoGrupo(usuario.papel, grupoAtivo.id)
  const lojasDasOrigens = usaVisao ? lojasDaVisao : usuario.lojaId ? [{ id: usuario.lojaId, grupoId: grupoAtivo.id }] : []
  const origensPorLojaDaTela = await origensPorLojaDaVisao(lojasDasOrigens)
  const filtros = filtrosDaLista(params, lojasDaLista, new Date())
  const { lojaId: lojaIdsDaConsulta, dataInicio } = filtros
  // Lista do diálogo Criar pedido: admin vê as motos do grupo ativo (spec #463, "Escopo de ações"), sem cair nas
  // lojas de outros grupos da visão; sem loja no grupo ativo, a lista fica vazia. aux_adm vê só a própria loja: o
  // servidor recusa moto de outra. Os demais seguem a loja do chip.
  const lojasDoDialogo = isAdmin ? lojaIdsGrupoAtivo : ehAuxDoGrupoInteiro(usuario.papel) ? (usuario.lojaId ? [usuario.lojaId] : []) : lojasDaLista

  const [pedidos, vendasDoBanco, motosDisponiveis, modelosOpts, vendedoresOpts, aprovacoesPendentes, podeAprovarValorMinimo] = await Promise.all([
    // Contador de pedidos pendentes segue a loja escolhida (spec #463, "Os números da tela seguem a loja escolhida").
    usaVisao ? listarTodosPedidos(lojasDaLista) : listarPedidosPorLoja(usuario.lojaId!),
    listarVendas(filtros),
    contaDoGrupoAtivo(usuario).then(c => listarMotosDisponiveisDasLojas(c, lojasDoDialogo)),
    contaDoGrupoAtivo(usuario).then(c => listarModelosDaConta(c)),
    listarUsuariosDaVisao(usuario, { papeis: PAPEIS_VENDE }),
    isAdmin ? listarAprovacoesPendentes(lojaIdsGrupoAtivo) : Promise.resolve([]),
    // Todas as linhas de aprovacoesPendentes pertencem ao grupo ativo (lojaIdsGrupoAtivo),
    // então uma checagem com qualquer loja dele já vale pra todas — ver podeAprovarVendaBaixoValor.
    isAdmin && lojaIdsGrupoAtivo.length > 0 ? podeAprovarVendaBaixoValor(usuario, lojaIdsGrupoAtivo[0]) : Promise.resolve(false),
  ])
  // Mesma lógica do podeAprovarValorMinimo acima: a lista já vem filtrada pelo
  // grupo ativo, então uma checagem no grupo ativo vale pra todas as linhas.
  const podeAprovarSensivel = await podeAprovarPagamentoSensivelNoGrupoAtivo(usuario)
  // Só quem pode desfazer vê o quadro: o Editar moto que marca a venda é só de sócio e admin (#544).
  const vendidasSemVenda = isAdmin ? await listarMotosVendidasSemVenda(await contaDoGrupoAtivo(usuario), filtroLoja.lojaIds) : []
  const vendasList = await checklistDasVendas(usuario, vendasDoBanco)

  const pendentes   = pedidos.filter(p => p.status === 'pendente')
  const concStats   = podeConciliacao ? calcConcStats(vendasList) : null
  const semNfSaida  = vendasList.filter(v => !v.notaFiscalSaida).length

  // Desconto é dado do administrativo: a listagem é da loja inteira, então dar a
  // coluna ao vendedor mostraria o desconto dos colegas dele.
  const podeVerDescontos = podeConciliacao
  // Mesma regra da action de editar, uma vez por loja das vendas listadas.
  const lojasDasVendas = [...new Set(vendasList.map(v => v.lojaId))]
  const lojasEditaveis = await lojasOndeVale(lojasDasVendas, id => podeEditarVendaDaLoja(usuario, id))
  const descontos = podeVerDescontos
    ? await descontosDasVendas(vendasList.map(v => v.id))
    : undefined
  const resumoDesconto = descontos
    ? [...descontos.values()].reduce(
        (a, d) => ({ qtd: a.qtd + 1, margem: a.margem + d.margem, preco: a.preco + d.preco, estimados: a.estimados + (d.estimado ? 1 : 0) }),
        { qtd: 0, margem: 0, preco: 0, estimados: 0 },
      )
    : null
  // Denominador do % de desconto: o valor das vendas listadas, não a contagem
  // delas — desconto é dinheiro e só compara contra dinheiro.
  const faturamentoLista = vendasList.reduce((a, v) => a + (Number(v.valor) || 0), 0)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Vendas</h1>
          <p className="text-muted-foreground text-sm">Pedidos e histórico de vendas</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {podeImprimirRelatorioVendas(usuario.papel) && (
            // Mesmos filtros da URL da lista: o relatório lê os mesmos parâmetros (#505).
            <PrintButton
              href={`/vendas/imprimir?${new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][])}`}
              rotulo="Imprimir relatório"
              className="min-h-11 sm:min-h-0"
            />
          )}
          <CriarPedidoDialog motos={motosDisponiveis} papel={usuario.papel} />
        </div>
      </div>

      <VendidasSemVendaPanel motos={vendidasSemVenda} />

      <AprovacoesPendentesPanel
        aprovacoes={aprovacoesPendentes}
        podeAprovarValorMinimo={podeAprovarValorMinimo}
        podeAprovarSensivel={podeAprovarSensivel}
      />

      {pendentes.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-semibold text-sm text-foreground">
            Pedidos Pendentes ({pendentes.length})
          </h2>
          {pendentes.map(p => (
            <PedidoCard
              key={p.id}
              pedido={p}
              papel={usuario.papel}
              usuarioId={usuario.id}
              lojaIdUsuario={usuario.lojaId ?? null}
              origens={origensPorLojaDaTela[p.lojaId] ?? []}
            />
          ))}
        </section>
      )}

      <section className="space-y-4">
        <h2 className="font-semibold text-sm text-foreground">
          Vendas Realizadas ({vendasList.length})
        </h2>

        {(concStats || semNfSaida > 0 || (resumoDesconto && resumoDesconto.qtd > 0)) && (
          // Celular: faixa que rola para o lado, sem barra à vista. Desktop: grade.
          <div className="-mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:grid lg:grid-cols-5 lg:gap-3 lg:overflow-visible lg:px-0 lg:pb-0 [&::-webkit-scrollbar]:hidden">
            {/* NF Saída pendente — sempre visível quando há pendências */}
            {semNfSaida > 0 && (
              <Kpi tom="aviso" titulo="Sem NF Saída" valor={semNfSaida} nota={`venda${semNfSaida !== 1 ? 's' : ''} sem nota fiscal`} />
            )}

            {/* Desconto concedido no recorte filtrado. Filtrando por um vendedor,
                este card é o total dele no período. */}
            {resumoDesconto && resumoDesconto.qtd > 0 && (
              <Kpi
                tom="perigo"
                titulo="Descontos"
                valor={`${fmt(resumoDesconto.margem)}${resumoDesconto.estimados > 0 ? '*' : ''}`}
                nota={`${resumoDesconto.qtd} de ${vendasList.length} vendas`
                  + (faturamentoLista > 0 ? ` · ${percentualDesconto(resumoDesconto.margem, faturamentoLista)}% do faturamento` : '')
                  + (resumoDesconto.preco > 0 ? ` · ${fmt(resumoDesconto.preco)} de preço` : '')}
              />
            )}

            {/* Conciliação — apenas para admin/aux_adm */}
            {concStats && (
              <>
                <Kpi tom="perigo" titulo="Conc. Pendentes" valor={concStats.pendente}
                  nota={concStats.valorPendente > 0 ? `${fmt(concStats.valorPendente)} em aberto` : undefined} />
                <Kpi tom="aviso" titulo="Conc. Parciais" valor={concStats.parcial}
                  nota={concStats.valorParcial > 0 ? `${fmt(concStats.valorParcial)} restante` : undefined} />
                <Kpi tom="ok" titulo="Conciliadas" valor={concStats.conciliada} nota="sem pendências" />
              </>
            )}
          </div>
        )}

        <VendasFiltros
          lojas={lojasOpts}
          modelos={modelosOpts}
          vendedores={vendedoresOpts}
          lojaIdDefault={lojaIdPadrao}
          lojasEscolhidas={filtroLoja.escolhidas}
          chassiInicial={params.q ?? ''}
          nfInicial={params.nf ?? ''}
          dataInicioInicial={dataInicio}
          dataFimInicial={params.ate ?? ''}
          podeConciliacao={podeConciliacao}
        />
        <VendasTable vendas={vendasList} papel={usuario.papel} usuarioLojaId={usuario.lojaId ?? null} podeForcar={podeForcar} lojasEditaveis={lojasEditaveis} vendedores={vendedoresOpts} origensPorLoja={origensPorLojaDaTela} descontos={descontos} />
        {resumoDesconto && resumoDesconto.estimados > 0 && (
          <p className="text-[11px] text-muted-foreground">
            * {resumoDesconto.estimados} desconto{resumoDesconto.estimados === 1 ? '' : 's'} reconstruído{resumoDesconto.estimados === 1 ? '' : 's'} com a
            tabela de preços atual — as aprovações anteriores a 21/08/2026 não guardavam o preço mínimo da época.
          </p>
        )}
        {podeVerDescontos && periodoAnteriorAoRegistro(dataInicio) && (
          <p className="text-[11px] text-muted-foreground">
            Desconto só é registrado a partir de 10/07/2026 — antes disso o pedido de aprovação não existia no sistema.
          </p>
        )}
      </section>
    </div>
  )
}
