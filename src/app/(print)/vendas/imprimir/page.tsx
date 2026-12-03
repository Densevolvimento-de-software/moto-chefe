import { redirect } from 'next/navigation'
import { getUsuarioLogado } from '@/lib/auth'
import { usuarioPodeAcessar } from '@/lib/navegacao-servidor'
import { getGrupoAtivo, listarLojaIdsDoGrupoAtivo, listarLojasDoGrupoAtivo } from '@/lib/grupo'
import { listarVendas } from '@/lib/queries/vendas'
import { diaBrt } from '@/lib/data-venda'
import {
  dataPadraoDoRelatorio,
  filtrarPorConciliacao,
  listaDoParametro,
  lojasDoFiltro,
  podeImprimirRelatorioVendas,
  totalDoRelatorio,
} from '@/lib/vendas-relatorio'
import { PrintButtons } from '../../relatorio-fabrica/imprimir/print-buttons'

// Mesma regra da lista (page.tsx de /vendas): quem é admin vê a lista de lojas do grupo ativo.
const ADMINS = ['admin_geral', 'admin_socio']

const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataCurta = (yyyyMmDd: string) => yyyyMmDd.split('-').reverse().join('/')

export default async function VendasImprimirPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const usuario = await getUsuarioLogado()
  if (!usuarioPodeAcessar(usuario, '/vendas') || !podeImprimirRelatorioVendas(usuario.papel)) redirect('/dashboard')

  const params = await searchParams
  const isAdmin = ADMINS.includes(usuario.papel)
  const [grupo, lojaIdsGrupo, lojasDoGrupo] = await Promise.all([
    getGrupoAtivo(usuario),
    isAdmin ? listarLojaIdsDoGrupoAtivo(usuario) : Promise.resolve([]),
    listarLojasDoGrupoAtivo(usuario),
  ])
  const permitidas = isAdmin ? lojaIdsGrupo : (usuario.lojaId ? [usuario.lojaId] : [])
  const lojaIds = lojasDoFiltro(params.loja, permitidas)
  const dataInicio = params.de ?? dataPadraoDoRelatorio(new Date())

  const vendas = await listarVendas({
    lojaId: lojaIds,
    modeloId: listaDoParametro(params.modelo),
    vendedorId: listaDoParametro(params.vendedor),
    chassiBusca: params.q,
    notaFiscal: params.nf,
    dataInicio,
    dataFim: params.ate,
  })
  const linhas = filtrarPorConciliacao(vendas, listaDoParametro(params.conc))
  const total = totalDoRelatorio(linhas)

  const nomesLojas = lojasDoGrupo.filter(l => lojaIds.includes(l.id)).map(l => l.nome)
  const ativos = [
    `Período: ${dataCurta(dataInicio)}${params.ate ? ` a ${dataCurta(params.ate)}` : ' em diante'}`,
    nomesLojas.length ? `Loja: ${nomesLojas.join(', ')}` : null,
    listaDoParametro(params.vendedor).length ? `${listaDoParametro(params.vendedor).length} vendedor(es) filtrado(s)` : null,
    listaDoParametro(params.modelo).length ? `${listaDoParametro(params.modelo).length} modelo(s) filtrado(s)` : null,
    params.q ? `Chassi: ${params.q}` : null,
    params.nf ? `Nº NF: ${params.nf}` : null,
    listaDoParametro(params.conc).length ? `Conciliação: ${listaDoParametro(params.conc).join(', ')}` : null,
  ].filter(Boolean)
  const agora = new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })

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
            <div className="sub">{grupo.nome}</div>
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
                  <td className="num">{fmt(Number(v.valor))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {linhas.length > 0 && (
          <div className="total">
            <span>{linhas.length} {linhas.length === 1 ? 'venda' : 'vendas'}</span>
            <span>Total: {fmt(total)}</span>
          </div>
        )}
      </div>
    </>
  )
}
