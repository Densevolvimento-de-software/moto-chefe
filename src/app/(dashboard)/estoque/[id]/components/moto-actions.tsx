'use client'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { VenderButton } from '../../components/vender-button'
import { GarantiaButton } from '../../components/garantia-button'
import { LogisticaButton } from '../../components/logistica-button'
import { NfSaidaButton } from '../../components/nf-saida-button'
import { podeOperarNfSaida } from '../../../vendas/papeis-nf-saida'
import { MontarButton } from '../../components/montar-button'
import { CancelarReservaButton } from '../../components/cancelar-reserva-button'
import { ResolverGarantiaButton } from './resolver-garantia-button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ArrowLeftRight, Printer } from 'lucide-react'
import { podeVendedorReservarForaDaLoja } from '@/lib/loja-galpao'
import { avisoDasAcoes, avisoVendaBarrada, motivoParaNaoAbrirGarantia, motivoParaNaoTransferir, motivoParaNaoVender, soPodeReservar } from '@/lib/estado-moto'
import type { DemandaCompativel } from '@/lib/queries/demandas'
import type { OrigemParaEscolher } from '@/lib/queries/origens-venda'
import type { PagamentoEntrada } from '@/lib/pagamentos-entrada'

type Usuario = { id: string; nome: string }
type Mecanico = { id: string; nome: string }
type Loja = { id: string; nome: string }

type Moto = {
  id: string
  status: string
  disponibilidade: string | null
  lojaId: string
  lojaNome: string
  marca: string
  modelo: string
  cor: string
  transferenciaPendente: boolean
  transferenciaDestino: string | null
  reservaId: string | null
  reservaValorEntrada: string | null
  reservaValorTotal: string | null
  reservaClienteNome: string | null
  reservaClienteCpf: string | null
  reservaClienteCelular: string | null
  reservaClienteEmail: string | null
  reservaClienteCep: string | null
  reservaClienteLogradouro: string | null
  reservaClienteNumero: string | null
  reservaClienteComplemento: string | null
  reservaClienteBairro: string | null
  reservaClienteCidade: string | null
  reservaClienteEstado: string | null
  reservaVendedorId: string | null
  reservaVendedorNome: string | null
  reservaMeioPagamento: string | null
  reservaCartaoOperadora: string | null
  reservaCartaoParcelas: string | null
  reservaPagamentos: PagamentoEntrada[] | null
}

type TaxasVenda = {
  taxasCartao: Record<string, number>
  taxasDebito: Record<string, number>
  taxasLink: Record<string, number>
  taxasFinanciamento: Record<string, number>
}

type Props = {
  moto: Moto
  papel: string
  isVendedor?: boolean
  vendedorId: string
  vendedorNome: string
  usuarios: Usuario[]
  mecanicos: Mecanico[]
  lojas: Loja[]
  lojaUsuarioId: string | null
  precoMinimoPix: number | null
  /** Entrada mínima da reserva da loja da moto, em % do preço PIX (#283). */
  entradaMinimaPct: number | null
  taxasVenda: TaxasVenda | null
  podeAprovarPagamentoSensivel: boolean
  demandasCompativeis?: DemandaCompativel[]
  /** Origens ativas do grupo da loja da moto, para o dialog de venda. */
  origens: OrigemParaEscolher[]
}

const podeVender    = new Set(['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'])
const podeGarantia  = new Set(['admin_geral', 'admin_socio', 'aux_adm'])
const podeLogistica = new Set(['admin_geral', 'admin_socio', 'aux_adm', 'vendedor'])
const podeMontar    = new Set(['admin_geral', 'admin_socio', 'aux_adm'])
// Cancelar reserva mexe em sinal já recebido — fica com o administrativo, não
// com quem vende.
const podeCancelarReserva = new Set(['admin_geral', 'admin_socio', 'aux_adm'])
const ADMINS        = new Set(['admin_geral', 'admin_socio'])

export function MotoActions({ moto, papel, isVendedor, vendedorId, vendedorNome, usuarios, mecanicos, lojas, lojaUsuarioId, precoMinimoPix, entradaMinimaPct, taxasVenda, podeAprovarPagamentoSensivel, demandasCompativeis, origens }: Props) {
  const isAdmin = ADMINS.has(papel)
  const abrirVenda = useSearchParams().get('vender') === '1'
  // Guardado no primeiro render: o replace abaixo tira o ?vender=1 da URL logo em seguida.
  const [avisoVenda] = useState(() => (abrirVenda ? avisoVendaBarrada(moto.status) : null))
  const router = useRouter()
  const pathname = usePathname()
  // O VenderButton já leu o pedido ao montar; sem limpar, recarregar a página reabriria a venda.
  useEffect(() => { if (abrirVenda) router.replace(pathname, { scroll: false }) }, [abrirVenda, router, pathname])
  const podeAlterar = isAdmin || moto.lojaId === lojaUsuarioId
  // isVendedor cobre quem vende sem ter 'vendedor' como papel principal.
  const podeVenderAqui = podeAlterar || ((isVendedor ?? papel === 'vendedor') && podeVendedorReservarForaDaLoja(moto.lojaId))
  const descricao = `${moto.modelo} · ${moto.cor} (${moto.lojaNome})`

  const acoes: React.ReactNode[] = []

  if (moto.status === 'vendida' && moto.disponibilidade === null) {
    if (podeAlterar && podeGarantia.has(papel)) {
      acoes.push(
        <GarantiaButton key="garantia" motoId={moto.id} descricao={descricao} showLabel />,
        <NfSaidaButton key="nf" motoId={moto.id} descricao={descricao} podeAdministrar={podeOperarNfSaida(papel)} papel={papel} />,
      )
    }
  } else {
    if (podeAlterar && podeGarantia.has(papel)) {
      acoes.push(
        <GarantiaButton key="garantia" motoId={moto.id} descricao={descricao} showLabel motivoBloqueio={motivoParaNaoAbrirGarantia(moto.status)} />
      )
    }

    if (podeAlterar && podeGarantia.has(papel) && moto.status === 'em_garantia') {
      acoes.push(
        <ResolverGarantiaButton key="resolver-garantia" motoId={moto.id} descricao={descricao} />
      )
    }

    if (podeVenderAqui && podeVender.has(papel)) {
      const vendePeloStatus = motivoParaNaoVender(moto.status) === null
      const podeVenderMoto = vendePeloStatus &&
        moto.disponibilidade !== 'reservada' &&
        moto.disponibilidade !== 'aguardando_aprovacao' && (
          moto.disponibilidade === 'disponivel' ||
          moto.status === 'em_garantia'
        )
      if (podeVenderMoto) {
        acoes.push(
          <VenderButton
            key="vender-acao"
            motoId={moto.id}
            descricao={descricao}
            vendedorId={vendedorId}
            vendedorNome={vendedorNome}
            papel={papel}
            usuarios={usuarios}
            origens={origens}
            showLabel
            precoMinimoPix={precoMinimoPix}
            entradaMinimaPct={entradaMinimaPct}
            taxasVenda={taxasVenda}
            podeAprovarPagamentoSensivel={podeAprovarPagamentoSensivel}
            demandasCompativeis={demandasCompativeis}
            abrirAoMontar={abrirVenda}
          />
        )
      }
      if (moto.disponibilidade === 'reservada' && moto.reservaValorEntrada) {
        // Finalizar a reserva só quando o status deixa vender; o Comprovante vale sempre.
        if (vendePeloStatus) acoes.push(
          <VenderButton
            key="vender-acao"
            motoId={moto.id}
            descricao={descricao}
            vendedorId={vendedorId}
            vendedorNome={vendedorNome}
            papel={papel}
            usuarios={usuarios}
            origens={origens}
            showLabel
            precoMinimoPix={precoMinimoPix}
            entradaMinimaPct={entradaMinimaPct}
            taxasVenda={taxasVenda}
            podeAprovarPagamentoSensivel={podeAprovarPagamentoSensivel}
            reservaAtiva={{
              valorEntrada: moto.reservaValorEntrada,
              valorTotal: moto.reservaValorTotal ?? '0',
              clienteNome: moto.reservaClienteNome ?? '',
              clienteCpf: moto.reservaClienteCpf ?? '',
              clienteCelular: moto.reservaClienteCelular ?? '',
              clienteEmail: moto.reservaClienteEmail ?? '',
              clienteCep: moto.reservaClienteCep ?? '',
              clienteLogradouro: moto.reservaClienteLogradouro ?? '',
              clienteNumero: moto.reservaClienteNumero ?? '',
              clienteComplemento: moto.reservaClienteComplemento ?? '',
              clienteBairro: moto.reservaClienteBairro ?? '',
              clienteCidade: moto.reservaClienteCidade ?? '',
              clienteEstado: moto.reservaClienteEstado ?? '',
              vendedorId: moto.reservaVendedorId ?? vendedorId,
              vendedorNome: moto.reservaVendedorNome,
              meioPagamento: moto.reservaMeioPagamento ?? 'pix',
              cartaoOperadora: moto.reservaCartaoOperadora,
              cartaoParcelas: moto.reservaCartaoParcelas,
              pagamentos: moto.reservaPagamentos,
            }}
          />
        )
        if (moto.reservaId) {
          acoes.push(
            <a
              key="imprimir-reserva"
              href={`/reservas/${moto.reservaId}/imprimir`}
              target="_blank"
              rel="noopener noreferrer"
              title="Imprimir comprovante da reserva"
              className="h-8 gap-1.5 text-xs border border-border text-muted-foreground hover:bg-muted rounded-md px-3 inline-flex items-center"
            >
              <Printer size={14} />
              Comprovante
            </a>
          )
        }
      }
      if (soPodeReservar(moto)) {
        acoes.push(
          <VenderButton
            key="vender-acao"
            motoId={moto.id}
            descricao={descricao}
            vendedorId={vendedorId}
            vendedorNome={vendedorNome}
            papel={papel}
            usuarios={usuarios}
            origens={origens}
            soReserva
            showLabel
            precoMinimoPix={precoMinimoPix}
            entradaMinimaPct={entradaMinimaPct}
            taxasVenda={taxasVenda}
            podeAprovarPagamentoSensivel={podeAprovarPagamentoSensivel}
            demandasCompativeis={demandasCompativeis}
          />
        )
      }
    }

    if (podeAlterar && podeCancelarReserva.has(papel) && moto.disponibilidade === 'reservada' && moto.reservaId) {
      acoes.push(
        <CancelarReservaButton
          key="cancelar-reserva"
          reservaId={moto.reservaId}
          descricao={descricao}
          clienteNome={moto.reservaClienteNome}
          valorEntrada={moto.reservaValorEntrada}
          showLabel
        />
      )
    }

    if (podeAlterar && podeMontar.has(papel) && moto.status === 'caixa') {
      acoes.push(
        <MontarButton key="montar" motoId={moto.id} descricao={descricao} mecanicos={mecanicos} showLabel />
      )
    }

    if (podeAlterar && podeLogistica.has(papel) && moto.disponibilidade !== 'vendida') {
      if (moto.transferenciaPendente) {
        acoes.push(
          <span
            key="transf-pendente"
            title={moto.transferenciaDestino ?? 'Transferência pendente'}
            className="h-8 flex items-center gap-1.5 text-xs text-info cursor-default"
          >
            <ArrowLeftRight size={14} />
            {moto.transferenciaDestino ?? 'Transf. pendente'}
          </span>
        )
      } else if (motivoParaNaoTransferir(moto.status) === null) {
        acoes.push(
          <LogisticaButton
            key="logistica"
            motoId={moto.id}
            descricao={descricao}
            lojaAtualId={moto.lojaId}
            lojas={lojas}
            showLabel
          />
        )
      }
    }
  }

  if (acoes.length === 0) return null
  const fraseDasAcoes = avisoDasAcoes(moto.status)

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">Ações</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {avisoVenda && (
          <div role="status" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning">
            <p className="font-medium">{avisoVenda.titulo}</p>
            <p>{avisoVenda.texto}</p>
          </div>
        )}
        <div className="flex items-center gap-2 flex-wrap">
          {acoes}
        </div>
        {fraseDasAcoes && <p className="text-xs text-muted-foreground">{fraseDasAcoes}</p>}
      </CardContent>
    </Card>
  )
}
