import { notFound } from 'next/navigation'
import { buscarDemandaParaRecibo } from '@/lib/queries/demandas'
import { getUsuarioLogado } from '@/lib/auth'
import { podeLerNaLoja } from '@/lib/acesso-registro'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { PrintTrigger } from '@/components/print-trigger'
import { normalizarPagamentos } from '@/lib/pagamentos-entrada'
import { rotuloDocumento } from '@/lib/documento'

const fmtR = (v: string | null) =>
  v ? parseFloat(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '—'

const meioLabel: Record<string, string> = {
  pix: 'PIX', dinheiro: 'Dinheiro', cartao_credito: 'Cartão de Crédito',
  cartao_debito: 'Cartão de Débito', financiamento: 'Financiamento',
  link_pagamento: 'Link de Pagamento', transferencia: 'Transferência Bancária',
}

export default async function ImprimirDemandaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [demanda, usuario] = await Promise.all([buscarDemandaParaRecibo(id), getUsuarioLogado()])
  if (!demanda || !demanda.sinalRecebido) notFound()

  if (!(await podeLerNaLoja(usuario, demanda.lojaId))) notFound()

  // Demanda anterior à migração 0089 tem `pagamentos` nulo e vira uma linha só.
  const pagamentos = normalizarPagamentos({ ...demanda, valorTotal: demanda.valorSinal })

  const recebidoEm = format(new Date(demanda.sinalRecebidoEm ?? demanda.criadoEm), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
  const geradoEm = format(new Date(), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
  const endereco = [
    demanda.clienteLogradouro,
    demanda.clienteNumero && `nº ${demanda.clienteNumero}`,
    demanda.clienteComplemento,
  ].filter(Boolean).join(', ')
  const cidadeEstado = [demanda.clienteBairro, demanda.clienteCidade, demanda.clienteEstado].filter(Boolean).join(' — ')

  return (
    <>
      <PrintTrigger />
      <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        .tema-claro { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: var(--foreground); background: var(--card); padding: 28px 32px; }
        .hdr  { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid var(--foreground); padding-bottom: 14px; margin-bottom: 18px; }
        .os-n { font-size: 26px; font-weight: 900; }
        .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 14px; }
        .card  { border: 1px solid var(--border); border-radius: 8px; padding: 12px; }
        .card h2 { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--muted-foreground); margin-bottom: 8px; }
        .f  { margin-bottom: 5px; }
        .fl { font-size: 9px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted-foreground); display: block; margin-bottom: 1px; }
        .fv { font-size: 12px; font-weight: 600; }
        .obs { background: var(--muted); border: 1px solid var(--border); border-radius: 8px; padding: 12px; margin-bottom: 14px; }
        .obs h2 { font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--muted-foreground); margin-bottom: 6px; }
        .obs p  { font-size: 12px; line-height: 1.55; }
        table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
        td { border: 1px solid var(--border); padding: 7px 9px; font-size: 12px; }
        .tr { text-align: right; }
        .tot td { font-weight: 700; background: var(--muted); }
        .grand { font-size: 15px; font-weight: 900; color: var(--success); }
        .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; margin-top: 48px; }
        .sig  { text-align: center; }
        .sigline { border-top: 1px solid var(--foreground); padding-top: 5px; font-size: 10px; color: var(--muted-foreground); }
        .ftr { text-align: center; font-size: 9px; color: var(--muted-foreground); margin-top: 20px; border-top: 1px solid var(--border); padding-top: 10px; }
        @media print {
          .tema-claro { padding: 0; }
          @page { margin: 1.5cm; }
        }
      `}</style>

      <div className="hdr">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/motochefe-logo.png" alt="MotoChefe" style={{ height: 44, width: 'auto' }} />
          <div>
            <p style={{ fontWeight: 700, fontSize: 14, color: 'var(--foreground)' }}>MotoChefe {demanda.grupoNome}</p>
            <p style={{ fontSize: 10, color: 'var(--muted-foreground)', marginTop: 2 }}>{demanda.lojaNome}</p>
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div className="os-n">Recibo de Sinal{demanda.numero ? ` #${demanda.numero}` : ''}</div>
          <p style={{ fontSize: 10, color: 'var(--muted-foreground)', marginTop: 4 }}>Recebido em: {recebidoEm}</p>
          <p style={{ fontSize: 10, color: 'var(--warning)', marginTop: 2 }}>Encomenda: veículo a ser disponibilizado</p>
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <h2>Cliente</h2>
          <div className="f"><span className="fl">Nome</span><span className="fv">{demanda.clienteNome}</span></div>
          <div className="f"><span className="fl">{rotuloDocumento(demanda.clienteCpf)}</span><span className="fv">{demanda.clienteCpf}</span></div>
          <div className="f"><span className="fl">Celular</span><span className="fv">{demanda.clienteCelular}</span></div>
          {demanda.clienteEmail && (
            <div className="f"><span className="fl">E-mail</span><span className="fv">{demanda.clienteEmail}</span></div>
          )}
          {endereco && (
            <div className="f"><span className="fl">Endereço</span><span className="fv">{endereco}{cidadeEstado && ` — ${cidadeEstado}`}</span></div>
          )}
        </div>
        <div className="card">
          <h2>Veículo pretendido</h2>
          <div className="f"><span className="fl">Modelo</span><span className="fv">{demanda.modelo}</span></div>
          <div className="f"><span className="fl">Cor</span><span className="fv">{demanda.cor}</span></div>
          <div className="f"><span className="fl">Situação</span><span className="fv">Encomenda — veículo a ser localizado</span></div>
        </div>
      </div>

      <table>
        <tbody>
          <tr className="tot">
            <td><span className="grand">Valor do sinal recebido</span></td>
            <td className="tr"><span className="grand">{fmtR(demanda.valorSinal)}</span></td>
          </tr>
          {pagamentos.length === 0 ? (
            <tr>
              <td style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>Meio de pagamento</td>
              <td className="tr" style={{ fontSize: 11 }}>—</td>
            </tr>
          ) : pagamentos.map((p, i) => (
            <tr key={i}>
              <td style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>
                {i === 0 ? (pagamentos.length > 1 ? 'Meios de pagamento' : 'Meio de pagamento') : ''}
              </td>
              <td className="tr" style={{ fontSize: 11 }}>
                {meioLabel[p.tipo] ?? p.tipo}
                {p.parcelas && p.parcelas > 1 ? ` — ${p.parcelas}x` : ''}
                {pagamentos.length > 1 ? ` — ${fmtR(String(p.valor))}` : ''}
              </td>
            </tr>
          ))}
          <tr>
            <td style={{ fontSize: 11, color: 'var(--muted-foreground)' }}>Atendente</td>
            <td className="tr" style={{ fontSize: 11 }}>{demanda.solicitanteNome}</td>
          </tr>
        </tbody>
      </table>

      <div className="obs">
        <h2>Termos</h2>
        <p>Sinal referente à encomenda de veículo a ser disponibilizado (modelo e cor acima). Este comprovante formaliza o recebimento do sinal; o valor será considerado na negociação quando o veículo estiver disponível no estoque. A não disponibilização do veículo enseja a devolução do sinal, a critério da loja.</p>
      </div>

      <div className="sigs">
        <div className="sig">
          <div style={{ height: 50 }} />
          <div className="sigline">Assinatura do Cliente</div>
        </div>
        <div className="sig">
          <div style={{ height: 50 }} />
          <div className="sigline">Assinatura do Atendente</div>
        </div>
      </div>

      <div className="ftr">
        <p>MOVA — Sistema de Gestão · MotoChefe {demanda.grupoNome}</p>
        <p>Gerado em {geradoEm}</p>
      </div>
    </>
  )
}
