import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { listarLojasDaVisao } from '@/lib/grupo'
import { escopoDeLojasVisiveis, gruposDasLojasImpressas } from '@/lib/vendas-escopo'
import { filtroDeLoja, rotularLojasDosGrupos } from '@/lib/lojas-dos-grupos-visiveis'
import { listarVendas } from '@/lib/queries/vendas'
import { dataEHoraBrt, dataPuraBr, diaBrt } from '@/lib/data-venda'
import {
  filtrarPorConciliacao,
  filtrosDaLista,
  listaDoParametro,
  podeImprimirRelatorioVendas,
  totalDoRelatorio,
} from '@/lib/vendas-relatorio'
import { moeda } from '@/lib/moeda'
import { PrintButtons } from '../../relatorio-fabrica/imprimir/print-buttons'

export default async function VendasImprimirPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/vendas') || !podeImprimirRelatorioVendas(usuario.papel)) redirect('/dashboard')

  const params = await searchParams
  // Mesmo escopo da lista (#473): o papel sai com as lojas que a tela mostrou, inclusive inativas.
  const lojasDaTela = await listarLojasDaVisao(usuario, { incluirInativas: true })
  const { permitidas } = escopoDeLojasVisiveis(usuario, lojasDaTela)
  const filtroLoja = filtroDeLoja(lojasDaTela, permitidas, listaDoParametro(params.loja))
  const filtros = filtrosDaLista(params, filtroLoja.lojaIds, new Date())
  const lojaIds = filtros.lojaId
  const dataInicio = filtros.dataInicio

  const vendas = await listarVendas(filtros)
  const linhas = filtrarPorConciliacao(vendas, listaDoParametro(params.conc))
  const total = totalDoRelatorio(linhas)

  // Nomes como na tela: o grupo entra no nome quando há mais de um. A tela rotula só as ativas; a inativa vai com o nome cru.
  const rotuladasAtivas = new Map(rotularLojasDosGrupos(lojasDaTela.filter(l => l.ativa)).map(l => [l.id, l.nome]))
  const nomesLojas = lojasDaTela.filter(l => lojaIds.includes(l.id)).map(l => rotuladasAtivas.get(l.id) ?? l.nome)
  const ativos = [
    `Período: ${dataPuraBr(dataInicio)}${params.ate ? ` a ${dataPuraBr(params.ate)}` : ' em diante'}`,
    nomesLojas.length ? `Loja: ${nomesLojas.join(', ')}` : null,
    listaDoParametro(params.vendedor).length ? `${listaDoParametro(params.vendedor).length} vendedor(es) filtrado(s)` : null,
    listaDoParametro(params.modelo).length ? `${listaDoParametro(params.modelo).length} modelo(s) filtrado(s)` : null,
    params.q ? `Chassi: ${params.q}` : null,
    params.nf ? `Nº NF: ${params.nf}` : null,
    listaDoParametro(params.conc).length ? `Conciliação: ${listaDoParametro(params.conc).join(', ')}` : null,
  ].filter(Boolean)
  const agora = dataEHoraBrt(new Date().toISOString())

  return (
    <>
      <style>{`
        .page-wrap { max-width: 900px; margin: 0 auto; padding: 32px 24px; font-family: 'Geist', -apple-system, Arial, sans-serif; }
        .actions-bar { display: flex; gap: 10px; justify-content: flex-end; margin-bottom: 24px; }
        .btn { padding: 8px 18px; border-radius: 8px; font-size: 14px; font-weight: 500; cursor: pointer;
          border: 1.5px solid var(--border); background: var(--card); color: var(--foreground); }
        .btn-primary { background: var(--foreground); color: var(--card); border-color: var(--foreground); }
        .cab { display: flex; justify-content: space-between; gap: 16px; padding-bottom: 14px; border-bottom: 3px solid var(--foreground); }
        .titulo { font-size: 18px; font-weight: 700; }
        .sub { font-size: 12px; color: var(--muted-foreground); margin-top: 3px; }
        .filtros { background: var(--muted); border-radius: 8px; padding: 8px 14px; font-size: 12px; color: var(--muted-foreground); margin: 14px 0; }
        table { width: 100%; border-collapse: collapse; font-size: 12px; }
        th { text-align: left; font-size: 11px; color: var(--muted-foreground); font-weight: 600; padding: 6px 4px; border-bottom: 2px solid var(--foreground); }
        td { padding: 7px 4px; border-bottom: 1px solid var(--border); vertical-align: top; }
        .num { text-align: right; font-variant-numeric: tabular-nums; }
        .mono { font-family: ui-monospace, monospace; font-size: 11px; }
        .peq { font-size: 11px; color: var(--muted-foreground); }
        .total { display: flex; justify-content: flex-end; gap: 24px; font-weight: 700; margin-top: 14px; padding-top: 8px; border-top: 2px solid var(--foreground); }
        .vazio { text-align: center; padding: 48px; color: var(--muted-foreground); }
        .rodape { margin-top: 18px; font-size: 10px; color: var(--muted-foreground); }
        @media print {
          .actions-bar { display: none !important; }
          .page-wrap { padding: 0; max-width: 100%; }
          .filtros { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          @page { margin: 14mm 12mm; size: A4 portrait; }
        }
      `}</style>
      <div className="page-wrap">
        <PrintButtons />
        <div className="cab">
          <div>
            <div className="titulo">Relatório de vendas</div>
            <div className="sub">{gruposDasLojasImpressas(lojasDaTela, lojaIds)}{nomesLojas.length > 0 && ` · ${nomesLojas.join(', ')}`}</div>
          </div>
          <div className="sub" style={{ textAlign: 'right' }}>Impresso em {agora}<br />por {usuario.nome}</div>
        </div>
        <div className="filtros">{ativos.length ? ativos.join(' · ') : 'Sem filtros'}</div>

        {linhas.length === 0 ? (
          <div className="vazio">Nenhuma venda com estes filtros.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th style={{ width: '7%' }}>Nº</th>
                <th style={{ width: '10%' }}>Data</th>
                <th>Moto</th>
                <th style={{ width: '20%' }}>Cliente</th>
                <th style={{ width: '13%' }}>Vendedor</th>
                <th style={{ width: '12%' }}>Loja</th>
                <th className="num" style={{ width: '13%' }}>Valor</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(v => (
                <tr key={v.id}>
                  <td className="mono">#{v.numero}</td>
                  <td>{diaBrt(v.dataVenda.toISOString())}</td>
                  <td>{v.modelo} · {v.cor}<br /><span className="peq">{v.chassi}</span></td>
                  <td>{v.clienteNome}</td>
                  <td>{v.vendedorNome}</td>
                  <td>{v.lojaNome}</td>
                  <td className="num">{moeda(v.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {linhas.length > 0 && (
          <div className="total">
            <span>{linhas.length} {linhas.length === 1 ? 'venda' : 'vendas'}</span>
            <span>Total: {moeda(total)}</span>
          </div>
        )}
        <div className="rodape">Valores são da venda, sem desconto e sem dados de conciliação.</div>
      </div>
    </>
  )
}
