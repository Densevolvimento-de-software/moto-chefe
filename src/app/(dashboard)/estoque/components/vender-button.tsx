'use client'
import { useMaquininhas } from '@/components/use-maquininhas'
import { useState, useEffect } from 'react'
import { hojeBrt } from '@/lib/data-venda'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CurrencyInput } from '@/components/ui/currency-input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { OrigemVendaSelect, origemPreenchida } from '@/components/origem-venda-select'
import type { OrigemParaEscolher } from '@/lib/queries/origens-venda'
import { Search, ShoppingCart, CalendarClock, AlertTriangle, CheckCircle2, UserCheck, UserX, Loader2 } from 'lucide-react'
import { PagamentosFields, pgtoIncompleto, TIPOS_COM_PARCELAS, type Pgto } from './pagamentos-fields'
import { registrarVendaCompletaAction, registrarReservaAction, buscarPrecoMinimoAction, buscarClientePorCpfAction, solicitarAprovacaoVendaAction } from '../../vendas/actions'
import { calcLiquidoRecebido, fmtBRL, type TaxasVenda } from '@/lib/preco-minimo'
import { fraseEntradaMinimaTela, validarReserva } from '@/lib/entrada-minima-reserva'
import { normalizarPagamentos, type PagamentoEntrada } from '@/lib/pagamentos-entrada'
import { lerDocumentoCliente, soDigitosDoc, tipoPessoaSeCompleto } from '@/lib/documento'
import { comPessoaGravada } from '@/lib/pessoas-gravadas'
import { ContribuinteIcmsCampos, DocumentoClienteInput, RepresentanteLegalCampos, TipoPessoaEtiqueta } from '@/components/documento-cliente'

/** Add/remove/update das linhas de pagamento — a venda e a reserva têm um jogo cada. */
function pgtoHandlers(setter: React.Dispatch<React.SetStateAction<Pgto[]>>) {
  return {
    add: () => setter(p => [...p, { id: Date.now().toString(), tipo: '', valor: '' }]),
    remove: (id: string) => setter(p => p.filter(x => x.id !== id)),
    update: (id: string, campo: keyof Pgto, val: string) =>
      setter(p => p.map(x => x.id === id
        ? { ...x, [campo]: val, ...(campo === 'tipo' ? { operadora: undefined, parcelas: undefined, autorizacao: undefined } : {}) }
        : x
      )),
  }
}

type Usuario = { id: string; nome: string }

type DadosReservaAtiva = {
  valorEntrada: string
  valorTotal: string
  // Colunas legadas — valem para reserva anterior à migração 0088, quando a
  // entrada tinha uma forma só. Use normalizarPagamentos, não elas.
  meioPagamento: string
  cartaoOperadora?: string | null
  cartaoParcelas?: string | null
  pagamentos?: PagamentoEntrada[] | null
  clienteNome: string
  clienteCpf: string
  clienteCelular: string
  clienteEmail: string
  clienteCep: string
  clienteLogradouro: string
  clienteNumero: string
  clienteComplemento: string
  clienteBairro: string
  clienteCidade: string
  clienteEstado: string
  vendedorId: string
  vendedorNome: string | null
}

type DemandaVinculavel = {
  id: string
  numero: number | null
  valorSinal: string | null
  meioPagamento: string | null
  solicitanteNome: string
  clienteNome: string | null
  clienteCpf: string | null
  clienteCelular: string | null
  clienteEmail: string | null
  clienteCep: string | null
  clienteLogradouro: string | null
  clienteNumero: string | null
  clienteComplemento: string | null
  clienteBairro: string | null
  clienteCidade: string | null
  clienteEstado: string | null
}

type Props = {
  motoId: string
  descricao: string
  vendedorId: string
  vendedorNome: string
  papel: string
  usuarios: Usuario[]
  soReserva?: boolean
  reservaAtiva?: DadosReservaAtiva
  showLabel?: boolean
  precoMinimoPix?: number | null
  /** Entrada mínima da reserva da loja da moto, em % do preço PIX; vem junto com o preço (#283). */
  entradaMinimaPct?: number | null
  taxasVenda?: TaxasVenda | null
  podeAprovarPagamentoSensivel?: boolean
  demandasCompativeis?: DemandaVinculavel[]
  /** Origens ativas do grupo da loja da moto. Obrigatória para fechar venda. */
  origens: OrigemParaEscolher[]
  /** Abre a venda ao montar: vindo do "Registrar venda" do quadro de vendidas sem venda (#544). */
  abrirAoMontar?: boolean
}

// Financiamento saiu daqui em 01/09/2026: a venda financiada é lançada direto e a
// conferência acontece depois, na conciliação, onde o financiamento nasce pendente
// até o admin_geral confirmar que caiu na conta. Ver precisaConciliar em
// @/lib/conciliacao-status.
const TIPOS_PAGAMENTO_SENSIVEL = new Set(['transferencia'])

export function VenderButton({ motoId, descricao, vendedorId, vendedorNome, papel, usuarios, soReserva, reservaAtiva, showLabel, precoMinimoPix: precoMinimoPixProp, entradaMinimaPct: entradaMinimaPctProp, taxasVenda: taxasVendaProp, podeAprovarPagamentoSensivel = false, demandasCompativeis, origens, abrirAoMontar }: Props) {
  const maquininhas = useMaquininhas({ moto: motoId })
  const [open, setOpen] = useState(false)
  const [tipo, setTipo] = useState<'venda' | 'reserva'>(soReserva ? 'reserva' : 'venda')
  const [loading, setLoading] = useState(false)
  const [vendedorSelecionado, setVendedorSelecionado] = useState(vendedorId)
  // Reserva com vendedor desativado: o nome gravado segue no campo; a lista traz só os ativos.
  const escolhasVendedor = comPessoaGravada(usuarios, reservaAtiva?.vendedorNome ? { id: reservaAtiva.vendedorId, nome: reservaAtiva.vendedorNome } : null)
  const [reservaCriadaId, setReservaCriadaId] = useState<string | null>(null)
  const [demandaVinculadaId, setDemandaVinculadaId] = useState<string | null>(null)
  const [origemId, setOrigemId] = useState('')
  const [origemDetalhe, setOrigemDetalhe] = useState('')

  // Dados de precificação — podem vir via props (detalhe) ou buscados ao abrir (lista). A prop manda:
  // o Editar da moto muda a loja, a página relê e o botão continua montado; só o buscado fica no estado.
  const [precoBuscado, setPrecoBuscado] = useState<number | null>(null)
  const [entradaBuscada, setEntradaBuscada] = useState<number | null>(null)
  const precoMinimoPix = precoMinimoPixProp ?? precoBuscado
  const entradaMinimaPct = entradaMinimaPctProp ?? entradaBuscada
  const [taxasVenda, setTaxasVenda] = useState<TaxasVenda | null>(taxasVendaProp ?? null)

  // ── Dados do cliente ──
  const [clienteNome, setClienteNome] = useState('')
  const [clienteCpf, setClienteCpf] = useState('')
  const [clienteCelular, setClienteCelular] = useState('')
  const [clienteEmail, setClienteEmail] = useState('')
  const [clienteCep, setClienteCep] = useState('')
  const [clienteLogradouro, setClienteLogradouro] = useState('')
  const [clienteNumero, setClienteNumero] = useState('')
  const [clienteComplemento, setClienteComplemento] = useState('')
  const [clienteBairro, setClienteBairro] = useState('')
  const [clienteCidade, setClienteCidade] = useState('')
  const [clienteEstado, setClienteEstado] = useState('')
  const [representanteNome, setRepresentanteNome] = useState('')
  const [representanteCpf, setRepresentanteCpf] = useState('')
  const [indicadorIe, setIndicadorIe] = useState('nao_contribuinte')
  const [inscricaoEstadual, setInscricaoEstadual] = useState('')
  const [buscandoCep, setBuscandoCep] = useState(false)
  const [buscandoCliente, setBuscandoCliente] = useState(false)
  const [clienteStatus, setClienteStatus] = useState<'encontrado' | 'nao-encontrado' | null>(null)

  // ── Venda ──
  const [valorVenda, setValorVenda] = useState('')
  const [dataVenda, setDataVenda] = useState(hojeBrt())
  const [pgtos, setPgtos] = useState<Pgto[]>([{ id: '1', tipo: '', valor: '' }])
  const [motivo, setMotivo] = useState('')

  // Quando o total da venda muda numa finalização de reserva, atualiza o restante automaticamente
  useEffect(() => {
    if (!reservaAtiva) return
    const total = parseFloat(valorVenda) || 0
    const entrada = parseFloat(reservaAtiva.valorEntrada) || 0
    const restante = Math.max(0, total - entrada).toFixed(2)
    setPgtos(prev => prev.map(p => p.id === 'restante' ? { ...p, valor: restante } : p))
  }, [valorVenda]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Reserva ──
  const [valorReserva, setValorReserva] = useState('')
  const [valorTotalVenda, setValorTotalVenda] = useState('')
  // A entrada pode ser dividida em várias formas — mesmas linhas da venda.
  const [pgtosReserva, setPgtosReserva] = useState<Pgto[]>([{ id: '1', tipo: '', valor: '' }])
  const [dataPrevista, setDataPrevista] = useState('')

  function selecionarDemanda(id: string) {
    setDemandaVinculadaId(id || null)
    if (!id) return
    const d = demandasCompativeis?.find(x => x.id === id)
    if (!d) return
    setClienteNome(d.clienteNome ?? '')
    setClienteCpf(d.clienteCpf ?? '')
    setClienteCelular(d.clienteCelular ?? '')
    setClienteEmail(d.clienteEmail ?? '')
    const cepDigits = (d.clienteCep ?? '').replace(/\D/g, '')
    setClienteCep(cepDigits.length === 8 ? cepDigits.replace(/(\d{5})(\d{3})/, '$1-$2') : (d.clienteCep ?? ''))
    setClienteLogradouro(d.clienteLogradouro ?? '')
    setClienteNumero(d.clienteNumero ?? '')
    setClienteComplemento(d.clienteComplemento ?? '')
    setClienteBairro(d.clienteBairro ?? '')
    setClienteCidade(d.clienteCidade ?? '')
    setClienteEstado(d.clienteEstado ?? '')
    setClienteStatus('encontrado')
  }

  function resetForm(tipoInicial: 'venda' | 'reserva') {
    setReservaCriadaId(null)
    setRepresentanteNome(''); setRepresentanteCpf('')
    setIndicadorIe('nao_contribuinte'); setInscricaoEstadual('')
    setDemandaVinculadaId(null)
    setTipo(reservaAtiva ? 'venda' : tipoInicial)
    if (reservaAtiva) {
      setClienteNome(reservaAtiva.clienteNome)
      setClienteCpf(reservaAtiva.clienteCpf)
      setClienteCelular(reservaAtiva.clienteCelular)
      setClienteEmail(reservaAtiva.clienteEmail)
      setClienteCep(reservaAtiva.clienteCep)
      setClienteLogradouro(reservaAtiva.clienteLogradouro)
      setClienteNumero(reservaAtiva.clienteNumero)
      setClienteComplemento(reservaAtiva.clienteComplemento)
      setClienteBairro(reservaAtiva.clienteBairro)
      setClienteCidade(reservaAtiva.clienteCidade)
      setClienteEstado(reservaAtiva.clienteEstado)
      setValorVenda(reservaAtiva.valorTotal)
      const restante = (parseFloat(reservaAtiva.valorTotal) - parseFloat(reservaAtiva.valorEntrada)).toFixed(2)
      // Uma linha por forma de pagamento da entrada (reserva antiga vira uma só),
      // senão o dinheiro já recebido entraria na venda com a forma errada.
      setPgtos([
        ...normalizarPagamentos({
          pagamentos: reservaAtiva.pagamentos ?? null,
          meioPagamento: reservaAtiva.meioPagamento,
          valorTotal: reservaAtiva.valorEntrada,
          cartaoOperadora: reservaAtiva.cartaoOperadora,
          cartaoParcelas: reservaAtiva.cartaoParcelas,
        }).map((p, i) => ({
          id: `entrada-${i}`,
          tipo: p.tipo,
          valor: p.valor.toFixed(2),
          operadora: p.operadora,
          parcelas: p.parcelas ? String(p.parcelas) : undefined,
        })),
        { id: 'restante', tipo: '', valor: restante },
      ])
      setVendedorSelecionado(reservaAtiva.vendedorId)
      setClienteStatus('encontrado')
    } else {
      setClienteNome(''); setClienteCpf(''); setClienteCelular(''); setClienteEmail('')
      setClienteCep(''); setClienteLogradouro(''); setClienteNumero(''); setClienteComplemento('')
      setClienteBairro(''); setClienteCidade(''); setClienteEstado('')
      setClienteStatus(null)
      setValorVenda('')
      setVendedorSelecionado(vendedorId)
      setPgtos([{ id: '1', tipo: '', valor: '' }])
    }
    setDataVenda(hojeBrt())
    setValorReserva(''); setValorTotalVenda(''); setDataPrevista('')
    setPgtosReserva([{ id: '1', tipo: '', valor: '' }])
    setMotivo('')
  }

  async function abrir(tipoInicial: 'venda' | 'reserva') {
    resetForm(tipoInicial)
    setOpen(true)
    // Busca dados de precificação se não vieram via props (ex: aberto da listagem)
    if (!precoMinimoPixProp) {
      const info = await buscarPrecoMinimoAction(motoId)
      if (info) {
        setPrecoBuscado(info.valorMinimoPix)
        setEntradaBuscada(info.entradaMinimaPct)
        setTaxasVenda(info.taxas)
      }
    }
  }

  useEffect(() => {
    if (abrirAoMontar) abrir('venda')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Máscaras ──
  function handleDocumento(mascarado: string) {
    setClienteCpf(mascarado)
    setClienteStatus(null)
    if (tipoPessoaSeCompleto(mascarado)) buscarClientePorCpf(soDigitosDoc(mascarado))
  }

  async function buscarClientePorCpf(cpfDigits: string) {
    setBuscandoCliente(true)
    try {
      const resultado = await buscarClientePorCpfAction(cpfDigits)
      if (resultado) {
        setClienteNome(resultado.nome ?? '')
        setClienteCelular(resultado.celular ?? '')
        setClienteEmail(resultado.email ?? '')
        const cepDigits = (resultado.cep ?? '').replace(/\D/g, '')
        setClienteCep(cepDigits.length === 8 ? cepDigits.replace(/(\d{5})(\d{3})/, '$1-$2') : '')
        setClienteLogradouro(resultado.logradouro ?? '')
        setClienteNumero(resultado.numero ?? '')
        setClienteComplemento(resultado.complemento ?? '')
        setClienteBairro(resultado.bairro ?? '')
        setClienteCidade(resultado.cidade ?? '')
        setClienteEstado(resultado.estado ?? '')
        setIndicadorIe(resultado.indicadorIe ?? 'nao_contribuinte')
        setInscricaoEstadual(resultado.inscricaoEstadual ?? '')
        setClienteStatus('encontrado')
        // Se o cadastro tem CEP mas não tem cidade, busca automaticamente
        if (cepDigits.length === 8 && !resultado.cidade) {
          buscarCepDigits(cepDigits)
        }
      } else {
        setClienteStatus('nao-encontrado')
      }
    } catch {
      // silencioso — não bloqueia o fluxo
    } finally {
      setBuscandoCliente(false)
    }
  }

  function handleCelular(v: string) {
    const d = v.replace(/\D/g, '').slice(0, 11)
    setClienteCelular(d
      .replace(/(\d{2})(\d)/, '($1) $2')
      .replace(/(\d{5})(\d{1,4})$/, '$1-$2'))
  }

  function handleCep(v: string) {
    const d = v.replace(/\D/g, '').slice(0, 8)
    setClienteCep(d.replace(/(\d{5})(\d{1,3})$/, '$1-$2'))
    if (d.length === 8) buscarCepDigits(d)
  }

  async function buscarCepDigits(digits: string) {
    setBuscandoCep(true)
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`)
      const data = await res.json()
      if (data.erro) return
      setClienteLogradouro(data.logradouro ?? '')
      setClienteBairro(data.bairro ?? '')
      setClienteCidade(data.localidade ?? '')
      setClienteEstado(data.uf ?? '')
    } catch {
      // silencioso — campo fica editável
    } finally {
      setBuscandoCep(false)
    }
  }

  async function buscarCep() {
    const cep = clienteCep.replace(/\D/g, '')
    if (cep.length !== 8) { toast.error('CEP deve ter 8 dígitos'); return }
    setBuscandoCep(true)
    try {
      const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`)
      const data = await res.json()
      if (data.erro) { toast.error('CEP não encontrado'); return }
      setClienteLogradouro(data.logradouro ?? '')
      setClienteBairro(data.bairro ?? '')
      setClienteCidade(data.localidade ?? '')
      setClienteEstado(data.uf ?? '')
      setClienteNumero('')
      setClienteComplemento('')
    } catch {
      toast.error('Erro ao buscar CEP')
    } finally {
      setBuscandoCep(false)
    }
  }

  const pgtoVenda = pgtoHandlers(setPgtos)
  const pgtoReserva = pgtoHandlers(setPgtosReserva)

  // ── Validações de venda ──
  const tipoPessoa = tipoPessoaSeCompleto(clienteCpf)
  const valorNum = parseFloat(valorVenda) || 0
  const somatorio = pgtos.reduce((a, p) => a + (parseFloat(p.valor) || 0), 0)
  const somatorioOk = valorNum > 0 && Math.abs(somatorio - valorNum) < 0.01
  const cartaoIncompleto = pgtos.some(p => pgtoIncompleto(p, taxasVenda, maquininhas))
  const clientePreenchido = !!(clienteNome && lerDocumentoCliente(clienteCpf).ok && clienteCelular && clienteEmail)

  // ── Validação de preço mínimo (venda) ──
  const pgtoCalc = pgtos
    .filter(p => p.tipo && p.valor)
    .map(p => ({
      tipo: p.tipo,
      valor: parseFloat(p.valor) || 0,
      parcelas: p.parcelas ? parseInt(p.parcelas) : undefined,
    }))
  const liquidoEstimado = taxasVenda && pgtoCalc.length > 0
    ? calcLiquidoRecebido(pgtoCalc, taxasVenda)
    : null
  const liquidoOk = !precoMinimoPix || liquidoEstimado === null || liquidoEstimado >= precoMinimoPix - 0.01
  const bypassMinimo = ['admin_geral', 'admin_socio'].includes(papel)
  const precisaAprovacao = !liquidoOk && !bypassMinimo
  const valorOk = liquidoOk || bypassMinimo || (precisaAprovacao && motivo.trim().length > 0)
  const todosPgtosComParcelas = pgtos.filter(p => TIPOS_COM_PARCELAS.has(p.tipo)).every(p => !!p.parcelas)

  // ── Financiamento/transferência — só o responsável aprova, sempre (independente de valor/papel) ──
  const temPagamentoSensivel = pgtos.some(p => TIPOS_PAGAMENTO_SENSIVEL.has(p.tipo))
  const precisaAprovacaoSensivel = temPagamentoSensivel && !podeAprovarPagamentoSensivel

  // ── Validação de preço mínimo (reserva) ──
  const valorReservaNum = parseFloat(valorReserva) || 0
  const valorTotalNum = parseFloat(valorTotalVenda) || 0
  const somaReserva = pgtosReserva.reduce((a, p) => a + (parseFloat(p.valor) || 0), 0)
  const somaReservaOk = valorReservaNum > 0 && Math.abs(somaReserva - valorReservaNum) < 0.01
  const pgtosReservaOk = pgtosReserva.every(p => p.tipo && p.valor && !pgtoIncompleto(p, taxasVenda, maquininhas))
  const reservaValidacao = precoMinimoPix && entradaMinimaPct !== null
    ? { ...validarReserva(valorReservaNum, valorTotalNum, precoMinimoPix, entradaMinimaPct), entradaMinimaPct }
    : null

  const vendaValida = clientePreenchido && (
    tipo === 'venda'
      // Origem só vale para venda: reserva não pergunta (fica para o fechamento).
      ? !!(valorVenda && somatorioOk && pgtos.every(p => p.tipo && p.valor) && !cartaoIncompleto && valorOk
          && origemPreenchida(origens, origemId, origemDetalhe))
      : !!(valorReserva && valorTotalVenda && dataPrevista && somaReservaOk && pgtosReservaOk
          && (reservaValidacao ? reservaValidacao.entradaOk : true))
  )

  async function handleSubmit() {
    if (!vendaValida) return
    setLoading(true)
    try {
      const clienteBase = {
        clienteNome, clienteCpf, clienteCelular, clienteEmail,
        clienteCep: clienteCep.replace(/\D/g, ''),
        clienteLogradouro, clienteNumero, clienteComplemento,
        clienteBairro, clienteCidade, clienteEstado,
      }

      if (tipo === 'venda') {
        const payload = {
          motoId, ...clienteBase, valorTotal: valorVenda,
          ...(tipoPessoa === 'juridica' ? {
            representanteNome, representanteCpf,
            clienteIndicadorIe: indicadorIe, clienteInscricaoEstadual: inscricaoEstadual,
          } : {}),
          vendedorId: vendedorSelecionado,
          demandaVinculadaId,
          origemId,
          origemDetalhe: origemDetalhe.trim() || undefined,
          dataVenda: dataVenda || undefined,
          pagamentos: pgtos.map(p => ({
            tipo: p.tipo, valor: parseFloat(p.valor),
            ...(p.tipo === 'cartao_credito' ? { operadora: p.operadora, parcelas: parseInt(p.parcelas!) } : {}),
            ...(TIPOS_COM_PARCELAS.has(p.tipo) && p.tipo !== 'cartao_credito' && p.parcelas ? { parcelas: parseInt(p.parcelas) } : {}),
            ...((p.tipo === 'cartao_credito' || p.tipo === 'cartao_debito') && p.autorizacao?.trim() ? { autorizacao: p.autorizacao.trim() } : {}),
          })),
        }
        if (precisaAprovacaoSensivel) {
          const r = await solicitarAprovacaoVendaAction(payload, motivo, 'pagamento_sensivel')
          if (!r.ok) { toast.error(r.erro); return }
          toast.success('Venda com transferência bancária enviada para aprovação!')
        } else if (precisaAprovacao) {
          const r = await solicitarAprovacaoVendaAction(payload, motivo)
          if (!r.ok) { toast.error(r.erro); return }
          toast.success('Pedido de aprovação enviado!')
        } else {
          const r = await registrarVendaCompletaAction(payload)
          if (!r.ok) { toast.error(r.erro); return }
          toast.success('Venda registrada com sucesso!')
          const k = r.dados.kommo.resultado
          if (k === 'virado') {
            toast.success('Kommo: lead marcado como Venda Ganha automaticamente')
          } else if (k === 'ambiguo') {
            toast.warning('Kommo: há mais de um lead deste cliente em aberto — marque o certo como Venda Ganha manualmente.')
          } else if (k === 'nao_encontrado') {
            toast.message('Kommo: nenhum lead em aberto deste cliente. Se existir, marque como Venda Ganha.')
          }
        }
      } else {
        const r = await registrarReservaAction({
          motoId, ...clienteBase, valorReserva, valorTotalVenda,
          vendedorId: vendedorSelecionado,
          demandaVinculadaId,
          pagamentos: pgtosReserva.map(p => ({
            tipo: p.tipo,
            valor: parseFloat(p.valor),
            ...(p.operadora ? { operadora: p.operadora } : {}),
            ...(p.parcelas ? { parcelas: parseInt(p.parcelas) } : {}),
          })),
          dataPrevistaFinalizacao: dataPrevista,
          dataReserva: dataVenda || undefined,
        })
        if (!r.ok) { toast.error(r.erro); return }
        toast.success('Reserva registrada com sucesso!')
        setReservaCriadaId(r.dados.id)
        return
      }
      setOpen(false)
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Erro ao registrar')
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      {!soReserva && (
        <Button
          variant={showLabel ? 'outline' : 'ghost'}
          size={showLabel ? 'sm' : 'icon'}
          title={reservaAtiva ? 'Finalizar Venda (Reservada)' : 'Registrar Venda'}
          onClick={() => abrir('venda')}
          className={showLabel
            ? 'h-8 gap-1.5 text-xs border-success/50 text-success hover:bg-success/10'
            : 'h-8 w-8 text-success hover:text-success hover:bg-success/10'}
        >
          <ShoppingCart size={showLabel ? 14 : 16} />
          {showLabel && (reservaAtiva ? 'Finalizar Venda' : 'Vender')}
        </Button>
      )}
      {soReserva && (
        <Button
          variant={showLabel ? 'outline' : 'ghost'}
          size={showLabel ? 'sm' : 'icon'}
          title="Registrar Reserva"
          onClick={() => abrir('reserva')}
          className={showLabel
            ? 'h-8 gap-1.5 text-xs border-info/50 text-info hover:bg-info/10'
            : 'h-8 w-8 text-info hover:text-info hover:bg-info/10'}
        >
          <CalendarClock size={showLabel ? 14 : 16} />
          {showLabel && 'Reservar'}
        </Button>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className={reservaCriadaId ? 'sm:max-w-sm' : 'sm:max-w-6xl max-h-[92vh] overflow-hidden flex flex-col p-0'}>
          {reservaCriadaId ? (
            <div className="flex flex-col items-center gap-4 py-6 px-2 text-center">
              <CheckCircle2 size={40} className="text-success" />
              <div>
                <p className="font-semibold text-foreground">Reserva registrada com sucesso!</p>
                <p className="text-sm text-muted-foreground mt-1">Entregue o comprovante ao cliente.</p>
              </div>
              <div className="flex gap-2 w-full">
                <Button variant="outline" className="flex-1" onClick={() => setOpen(false)}>
                  Fechar
                </Button>
                <a
                  href={`/reservas/${reservaCriadaId}/imprimir`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-primary text-primary-foreground text-sm font-medium h-9 px-4 hover:bg-primary-hover"
                >
                  Imprimir comprovante
                </a>
              </div>
            </div>
          ) : (
          <>
          {/* ── Cabeçalho ── */}
          <DialogHeader className="px-6 pt-5 pb-4 border-b shrink-0">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <DialogTitle className="text-base">
                  {reservaAtiva ? 'Finalizar Venda' : tipo === 'venda' ? 'Registrar Venda' : 'Registrar Reserva'}
                </DialogTitle>
                <p className="text-sm text-muted-foreground truncate">{descricao}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {precoMinimoPix && (
                  <div className="flex items-center gap-2 text-xs px-3 py-1.5 rounded-md bg-muted border border-border text-muted-foreground">
                    <span className="font-medium">Mín. PIX:</span>
                    <span className="font-bold text-foreground">{fmtBRL(precoMinimoPix)}</span>
                    {tipo === 'reserva' && reservaValidacao && (
                      <span className="text-muted-foreground">· Entrada: <strong className="text-foreground">{fmtBRL(reservaValidacao.minimoEntrada)}</strong> ({reservaValidacao.entradaMinimaPct}%)</span>
                    )}
                  </div>
                )}
                {!soReserva && !reservaAtiva && (
                  <div className="flex gap-1.5">
                    <Button type="button" variant={tipo === 'venda' ? 'default' : 'outline'} size="sm" onClick={() => setTipo('venda')}>
                      Venda
                    </Button>
                    <Button type="button" variant={tipo === 'reserva' ? 'default' : 'outline'} size="sm" onClick={() => setTipo('reserva')}>
                      Reserva
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </DialogHeader>

          {/* ── Corpo: 2 colunas ── */}
          <div className="flex-1 overflow-hidden flex min-h-0">
            {/* Coluna esquerda — Vendedor + Cliente */}
            <div className="w-[52%] border-r overflow-y-auto px-6 py-5 space-y-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Dados do Cliente</p>

              {/* Origem — obrigatória para fechar venda; reserva não pergunta */}
              {tipo === 'venda' && (
                <OrigemVendaSelect
                  origens={origens}
                  origemId={origemId}
                  onOrigemChange={setOrigemId}
                  detalhe={origemDetalhe}
                  onDetalheChange={setOrigemDetalhe}
                />
              )}

              {/* Vínculo com demanda existente (cliente que já deu sinal) */}
              {!reservaAtiva && demandasCompativeis && demandasCompativeis.length > 0 && (
                <div className="rounded-lg border border-warning/30 bg-warning/10 p-3 space-y-2">
                  <Label className="text-warning">Vincular a uma demanda existente</Label>
                  <select
                    value={demandaVinculadaId ?? ''}
                    onChange={e => selecionarDemanda(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <option value="">Não vincular</option>
                    {demandasCompativeis.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.clienteNome ?? 'Cliente'}{d.numero ? ` — recibo #${d.numero}` : ''}{d.valorSinal ? ` — sinal ${fmtBRL(parseFloat(d.valorSinal))}` : ''}
                      </option>
                    ))}
                  </select>
                  {demandaVinculadaId && (() => {
                    const d = demandasCompativeis.find(x => x.id === demandaVinculadaId)
                    if (!d) return null
                    return (
                      <p className="text-xs text-warning">
                        Sinal já recebido nesta demanda{d.valorSinal ? `: ${fmtBRL(parseFloat(d.valorSinal))}` : ''}{d.numero ? ` (recibo #${d.numero})` : ''}. Lance o valor manualmente no pagamento.
                      </p>
                    )
                  })()}
                </div>
              )}

              {/* Vendedor + Data */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Vendedor</Label>
                  <Select value={vendedorSelecionado} onValueChange={v => setVendedorSelecionado(v ?? vendedorId)}>
                    <SelectTrigger className="w-full">
                      {escolhasVendedor.find(u => u.id === vendedorSelecionado)?.nome ?? 'Selecionar vendedor'}
                    </SelectTrigger>
                    <SelectContent>
                      {escolhasVendedor.map(u => (
                        <SelectItem key={u.id} value={u.id}>{u.nome}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>{tipo === 'venda' ? 'Data da Venda' : 'Data da Reserva'}</Label>
                  <Input type="date" value={dataVenda} onChange={e => setDataVenda(e.target.value)} />
                </div>
              </div>

              <div className="h-px bg-muted" />

              {/* Status do cliente */}
              <div className="flex items-center gap-2 h-5">
                {buscandoCliente && <Loader2 size={13} className="animate-spin text-muted-foreground" />}
                {!buscandoCliente && clienteStatus === 'encontrado' && (
                  <span className="flex items-center gap-1 text-xs text-success bg-success/10 border border-success/30 rounded px-1.5 py-0.5">
                    <UserCheck size={11} /> Dados carregados do cadastro
                  </span>
                )}
                {!buscandoCliente && clienteStatus === 'nao-encontrado' && (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground bg-muted border border-border rounded px-1.5 py-0.5">
                    <UserX size={11} /> Novo cliente — preencha os dados abaixo
                  </span>
                )}
                <TipoPessoaEtiqueta documento={clienteCpf} />
              </div>

              {/* Campos identificação */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>CPF/CNPJ <span className="text-destructive">*</span></Label>
                  <DocumentoClienteInput
                    value={clienteCpf}
                    onChange={handleDocumento}
                    autoFocus={!reservaAtiva}
                    ocultarValido={buscandoCliente}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Celular <span className="text-destructive">*</span></Label>
                  <Input value={clienteCelular} onChange={e => handleCelular(e.target.value)} placeholder="(00) 00000-0000" />
                </div>
                <div className="col-span-2 space-y-1">
                  <Label>{tipoPessoa === 'juridica' ? 'Razão social' : 'Nome completo'} <span className="text-destructive">*</span></Label>
                  <Input value={clienteNome} onChange={e => setClienteNome(e.target.value)} placeholder={tipoPessoa === 'juridica' ? 'Razão social da empresa' : 'Nome completo do cliente'} />
                </div>
                <div className="col-span-2 space-y-1">
                  <Label>E-mail <span className="text-destructive">*</span></Label>
                  <Input type="email" value={clienteEmail} onChange={e => setClienteEmail(e.target.value)} placeholder="email@exemplo.com" />
                </div>
                {tipo === 'venda' && tipoPessoa === 'juridica' && (
                  <RepresentanteLegalCampos
                    nome={representanteNome}
                    cpf={representanteCpf}
                    onNomeChange={setRepresentanteNome}
                    onCpfChange={setRepresentanteCpf}
                  />
                )}
                {tipo === 'venda' && tipoPessoa === 'juridica' && (
                  <ContribuinteIcmsCampos
                    indicador={indicadorIe}
                    inscricaoEstadual={inscricaoEstadual}
                    onIndicadorChange={setIndicadorIe}
                    onInscricaoEstadualChange={setInscricaoEstadual}
                  />
                )}
              </div>

              <div className="h-px bg-muted" />

              {/* Endereço */}
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">Endereço</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>CEP</Label>
                  <div className="flex gap-2">
                    <Input
                      value={clienteCep}
                      onChange={e => handleCep(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && buscarCep()}
                      placeholder="00000-000"
                    />
                    <Button type="button" variant="outline" size="icon" onClick={buscarCep} disabled={buscandoCep} title="Buscar CEP">
                      <Search size={14} />
                    </Button>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Estado</Label>
                  <Input value={clienteEstado} onChange={e => setClienteEstado(e.target.value.toUpperCase().slice(0, 2))} placeholder="SP" maxLength={2} />
                </div>
                <div className="col-span-2 space-y-1">
                  <Label>Logradouro</Label>
                  <Input value={clienteLogradouro} onChange={e => setClienteLogradouro(e.target.value)} placeholder="Rua, Avenida..." />
                </div>
                <div className="space-y-1">
                  <Label>Número</Label>
                  <Input value={clienteNumero} onChange={e => setClienteNumero(e.target.value)} placeholder="123" />
                </div>
                <div className="space-y-1">
                  <Label>Complemento</Label>
                  <Input value={clienteComplemento} onChange={e => setClienteComplemento(e.target.value)} placeholder="Apto, Bloco..." />
                </div>
                <div className="space-y-1">
                  <Label>Bairro</Label>
                  <Input value={clienteBairro} onChange={e => setClienteBairro(e.target.value)} placeholder="Bairro" />
                </div>
                <div className="space-y-1">
                  <Label>Cidade</Label>
                  <Input value={clienteCidade} onChange={e => setClienteCidade(e.target.value)} placeholder="Cidade" />
                </div>
              </div>
            </div>

            {/* Coluna direita — Pagamento */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-widest">
                {tipo === 'venda' ? 'Pagamento' : 'Dados da Reserva'}
              </p>

              {reservaAtiva && (
                <div className="text-sm px-3 py-3 rounded-lg border bg-info/10 text-info border-info/30 space-y-1">
                  <p className="font-semibold">Resumo da reserva</p>
                  <p>Total negociado: <span className="font-bold">{fmtBRL(parseFloat(valorVenda) || 0)}</span>
                    {valorVenda !== reservaAtiva.valorTotal && (
                      <span className="ml-1 text-xs text-info">(reservado: {fmtBRL(parseFloat(reservaAtiva.valorTotal))})</span>
                    )}
                  </p>
                  <p>Entrada recebida: <span className="font-bold">{fmtBRL(parseFloat(reservaAtiva.valorEntrada))}</span></p>
                  <p>Restante: <span className="font-bold">{fmtBRL(Math.max(0, (parseFloat(valorVenda) || 0) - parseFloat(reservaAtiva.valorEntrada)))}</span></p>
                </div>
              )}

              {tipo === 'venda' ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <Label>
                      Valor da Venda (R$) <span className="text-destructive">*</span>
                      {reservaAtiva && <span className="text-xs text-muted-foreground ml-1">— restante atualiza automaticamente</span>}
                    </Label>
                    <CurrencyInput value={valorVenda} onChange={setValorVenda} placeholder="0,00" />
                  </div>

                  <div className="space-y-2">
                    <Label>Formas de Pagamento <span className="text-destructive">*</span></Label>
                    <PagamentosFields
                      maquininhas={maquininhas}
                      pgtos={pgtos}
                      onAdd={pgtoVenda.add}
                      onRemove={pgtoVenda.remove}
                      onUpdate={pgtoVenda.update}
                      taxasVenda={taxasVenda}
                      comAutorizacao
                      rotulo={reservaAtiva
                        ? idx => idx === 0
                          ? 'Entrada recebida'
                          : (pgtos[idx]?.id === 'restante' ? 'Restante a receber' : null)
                        : undefined}
                    />
                  </div>

                  {valorNum > 0 && (
                    <div className={`text-sm px-3 py-2 rounded-md border font-medium ${
                      somatorioOk ? 'bg-success/10 text-success border-success/30' : 'bg-destructive/10 text-destructive border-destructive/30'
                    }`}>
                      {somatorioOk
                        ? `Somatório confere: R$ ${somatorio.toFixed(2).replace('.', ',')}`
                        : `Somatório R$ ${somatorio.toFixed(2).replace('.', ',')} ≠ Valor R$ ${valorNum.toFixed(2).replace('.', ',')}`
                      }
                    </div>
                  )}

                  {precoMinimoPix && taxasVenda && somatorioOk && todosPgtosComParcelas && liquidoEstimado !== null && (
                    <div className={`flex items-start gap-2 text-sm px-3 py-2 rounded-md border ${
                      liquidoOk ? 'bg-success/10 text-success border-success/30' : 'bg-destructive/10 text-destructive border-destructive/30'
                    }`}>
                      {liquidoOk
                        ? <CheckCircle2 size={16} className="mt-0.5 shrink-0" />
                        : <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                      }
                      <div>
                        <p className="font-medium">{liquidoOk ? 'Valor aprovado' : 'Abaixo do preço mínimo'}</p>
                        <p className="text-xs mt-0.5">
                          Líquido estimado: <strong>{fmtBRL(liquidoEstimado)}</strong>
                          {' '}/ Mínimo PIX: <strong>{fmtBRL(precoMinimoPix)}</strong>
                          {!liquidoOk && <span className="text-destructive"> — faltam {fmtBRL(precoMinimoPix - liquidoEstimado)}</span>}
                        </p>
                      </div>
                    </div>
                  )}

                  {temPagamentoSensivel && (
                    <div className={`flex items-start gap-2 text-sm px-3 py-2 rounded-md border ${
                      podeAprovarPagamentoSensivel ? 'bg-info/10 text-info border-info/30' : 'bg-warning/10 text-warning border-warning/30'
                    }`}>
                      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                      <p className="text-xs">
                        {podeAprovarPagamentoSensivel
                          ? 'Pagamento por transferência bancária — você pode confirmar direto.'
                          : 'Pagamento por transferência bancária precisa de aprovação do responsável antes de confirmar.'}
                      </p>
                    </div>
                  )}

                  {precisaAprovacao && (
                    <div className="space-y-1">
                      <Label>Motivo do pedido de aprovação <span className="text-destructive">*</span></Label>
                      <Textarea
                        value={motivo}
                        onChange={e => setMotivo(e.target.value)}
                        placeholder="Explique por que está vendendo abaixo do valor mínimo..."
                        rows={3}
                      />
                    </div>
                  )}
                </div>
              ) : (
                /* ── RESERVA ── */
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>
                        Valor da Entrada (R$) <span className="text-destructive">*</span>
                      </Label>
                      {reservaValidacao && <p className="text-xs text-muted-foreground">mín. {fmtBRL(reservaValidacao.minimoEntrada)} ({reservaValidacao.entradaMinimaPct}% do preço PIX)</p>}
                      <CurrencyInput
                        value={valorReserva}
                        onChange={setValorReserva}
                        placeholder="0,00"
                        className={valorReservaNum > 0 && reservaValidacao && !reservaValidacao.entradaOk ? 'border-destructive/50' : ''}
                      />
                      {valorReservaNum > 0 && reservaValidacao && !reservaValidacao.entradaOk && (
                        <p className="text-xs text-destructive flex items-center gap-1">
                          <AlertTriangle size={11} />
                          {fraseEntradaMinimaTela(reservaValidacao.minimoEntrada, reservaValidacao.entradaMinimaPct)}
                        </p>
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label>
                        Valor Total da Venda (R$) <span className="text-destructive">*</span>
                        {precoMinimoPix && <span className="block text-xs text-muted-foreground">PIX: {fmtBRL(precoMinimoPix)}</span>}
                      </Label>
                      <CurrencyInput
                        value={valorTotalVenda}
                        onChange={setValorTotalVenda}
                        placeholder="0,00"
                        className={valorTotalNum > 0 && reservaValidacao && !reservaValidacao.totalOk ? 'border-warning/50' : ''}
                      />
                      {valorTotalNum > 0 && reservaValidacao && !reservaValidacao.totalOk && (
                        <p className="text-xs text-warning flex items-center gap-1">
                          <AlertTriangle size={11} />
                          Abaixo do mínimo PIX — confirme
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label>Formas de Pagamento da Entrada <span className="text-destructive">*</span></Label>
                    <PagamentosFields
                      maquininhas={maquininhas}
                      pgtos={pgtosReserva}
                      onAdd={pgtoReserva.add}
                      onRemove={pgtoReserva.remove}
                      onUpdate={pgtoReserva.update}
                      taxasVenda={taxasVenda}
                    />
                  </div>

                  {valorReservaNum > 0 && (
                    <div className={`text-sm px-3 py-2 rounded-md border font-medium ${
                      somaReservaOk ? 'bg-success/10 text-success border-success/30' : 'bg-destructive/10 text-destructive border-destructive/30'
                    }`}>
                      {somaReservaOk
                        ? `Somatório confere: R$ ${somaReserva.toFixed(2).replace('.', ',')}`
                        : `Somatório R$ ${somaReserva.toFixed(2).replace('.', ',')} ≠ Entrada R$ ${valorReservaNum.toFixed(2).replace('.', ',')}`
                      }
                    </div>
                  )}

                  <div className="space-y-1">
                    <Label>Data Prevista de Finalização <span className="text-destructive">*</span></Label>
                    <Input type="date" value={dataPrevista} onChange={e => setDataPrevista(e.target.value)} />
                  </div>
                </div>
              )}
            </div>
          </div>

          <DialogFooter className="px-6 py-4 border-t shrink-0">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button onClick={handleSubmit} disabled={loading || !vendaValida}>
              {loading
                ? 'Salvando...'
                : tipo === 'reserva'
                  ? 'Confirmar Reserva'
                  : (precisaAprovacao || precisaAprovacaoSensivel)
                    ? 'Pedir aprovação'
                    : 'Confirmar Venda'}
            </Button>
          </DialogFooter>
          </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
