'use client'
import { useState, useTransition } from 'react'
import { CheckCircle2, Clock, ExternalLink, FileDown, FilePen, FileX, Loader2, RefreshCw, Trash2, Undo2, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { diaEHoraBrt } from '@/lib/data-venda'
import { CLASSE_BASE_DO_SELO, MENSAGEM_CANCELAMENTO_COM_DEVOLUCAO, MINUTOS_PARA_DESCARTAR, deveDesfazerFaturamento, ehDevolucaoViva, ehFinal, ehRecusada, limiteCancelamento, mostraFraseDaDevolucao, normalizarContador, podeDescartarTentativa, seloDoStatus, situacaoCancelamento } from '@/lib/notagateway/status'
import { cancelarNfePropriaAction, consultarNfePropriaAction, cancelarNfeExtemporaneaAction, descartarTentativaAction, type NotaResumo, type ResultadoTransmissao } from '../../vendas/nfe-propria-actions'
import { NfSaidaCartas } from './nf-saida-cartas'
import { DevolucaoNfDialog } from '../../vendas/components/devolucao-nf-dialog'
import { AutorizadaEmDaNf, StatusNotaGatewayDaNf } from '../../vendas/components/status-da-nf'
import { podeDevolverNf, podeDevolverNota } from '../../vendas/papeis-nf-saida'

/** `podeAdministrar`: cancelar, tentar de novo, descartar e carta são só da administração (o servidor recusa o resto, #535). `papel` decide a devolução (podeDevolverNota). */
type Props = { nota: NotaResumo; onAtualizada: (nota: NotaResumo) => void; podeAdministrar: boolean; papel: string }
type Acao = 'cancelar' | 'consultar' | 'descartar' | 'extemporaneo'

// Selos que só o cartão mostra; o resto vem de seloDoStatus (o diálogo da devolução usa a mesma função).
const SELO_CANCELADA = { rotulo: 'Cancelada', classes: 'border-input bg-muted text-muted-foreground' }
const SELO_CANCELAMENTO_RECUSADO = { rotulo: 'Cancelamento recusado', classes: 'border-destructive/30 bg-destructive/10 text-destructive' }
const SELO_CANCELANDO = { rotulo: 'Cancelando…', classes: 'border-warning/30 bg-warning/10 text-warning' }

const ACOES: Record<Acao, (notaId: string, motivo: string, contador: string) => Promise<ResultadoTransmissao>> = {
  cancelar: cancelarNfePropriaAction,
  extemporaneo: cancelarNfeExtemporaneaAction,
  consultar: id => consultarNfePropriaAction(id),
  descartar: id => descartarTentativaAction(id),
}

const ANDAMENTO: Record<Acao, string> = {
  cancelar: 'Pedindo o cancelamento à SEFAZ…',
  consultar: 'Consultando a Nota Gateway…',
  descartar: 'Conferindo com a Nota Gateway…',
  extemporaneo: 'Pedindo o cancelamento à SEFAZ…',
}

function falta(ate: Date) {
  const minutos = Math.max(0, Math.floor((ate.getTime() - Date.now()) / 60000))
  const horas = Math.floor(minutos / 60)
  return horas > 0 ? `${horas}h ${String(minutos % 60).padStart(2, '0')}min` : `${minutos}min`
}

export function NfSaidaCard({ nota, onAtualizada, podeAdministrar, papel }: Props) {
  const [devolvendo, setDevolvendo] = useState(false)
  const [formAberto, setFormAberto] = useState(false)
  const [extAberto, setExtAberto] = useState(false)
  const [contador, setContador] = useState('')
  const [motivo, setMotivo] = useState('')
  const [erro, setErro] = useState('')
  const [confirmarDescarte, setConfirmarDescarte] = useState(false)
  const [cartaAberta, setCartaAberta] = useState(false)
  // A nota saiu de Autorizada (ex.: cancelada no próprio card): o link some, e o formulário
  // fecha de vez, para não reabrir sozinho se o status voltar.
  const [statusVisto, setStatusVisto] = useState(nota.status)
  if (nota.status !== statusVisto) {
    setStatusVisto(nota.status)
    if (nota.status !== 'Autorizada') setCartaAberta(false)
  }
  const [acao, setAcao] = useState<Acao | null>(null)
  const [, startTransition] = useTransition()

  const producao = nota.ambiente === 'Producao'
  const situacao = situacaoCancelamento(nota, new Date())
  const limite = nota.dataAutorizacao ? limiteCancelamento(nota.dataAutorizacao) : null
  // Com devolução viva, a NF não se cancela: a frase toma o lugar dos botões de cancelar (#706).
  const comDevolucao = mostraFraseDaDevolucao(nota)
  const fraseDevolucao = <p className="rounded-md border border-border bg-muted p-3 text-xs text-foreground">{MENSAGEM_CANCELAMENTO_COM_DEVOLUCAO}</p>

  function executar(tipo: Acao) {
    setErro('')
    setAcao(tipo)
    startTransition(async () => {
      const r = await ACOES[tipo](nota.id, motivo, contador)
      setAcao(null)
      if (r.nota) {
        onAtualizada(r.nota)
        setFormAberto(false)
        setExtAberto(false)
        setConfirmarDescarte(false)
      }
      if (!r.ok) setErro(r.error)
    })
  }

  function abrirExtemporaneo() {
    setErro('')
    setMotivo('')
    setContador('')
    setExtAberto(true)
  }

  function abrirForm(motivoAnterior = '') {
    setErro('')
    setMotivo(motivoAnterior)
    setFormAberto(true)
  }

  const selo =
    nota.status === 'Cancelada' ? SELO_CANCELADA
    : nota.status === 'CancelamentoNegado' ? SELO_CANCELAMENTO_RECUSADO
    : situacao === 'em_andamento' ? SELO_CANCELANDO
    : seloDoStatus(nota.status)

  const devolucao = podeDevolverNota(papel, nota, new Date())
  const registro = nota.cancelamento && (
    <p className="text-xs text-muted-foreground wrap-anywhere">
      Motivo: <b>{nota.cancelamento.motivo}</b> · pedido por {nota.cancelamento.por ?? '—'} em {diaEHoraBrt(nota.cancelamento.em)}
      {nota.cancelamento.contador && <> · liberação pedida à SEFAZ por {nota.cancelamento.contador}</>}
    </p>
  )

  const botaoConsultar = (
    <Button variant="outline" size="sm" wrap onClick={() => executar('consultar')} className="gap-1">
      <RefreshCw size={13} /> Consultar
    </Button>
  )

  let corpo: React.ReactNode = null
  if (acao) {
    corpo = (
      <div className="flex items-center gap-2 rounded-md border border-border bg-muted p-3 text-foreground">
        <Loader2 size={16} className="animate-spin text-info" />
        <div>
          <p className="font-medium">{ANDAMENTO[acao]}</p>
          <p className="text-xs text-muted-foreground">Costuma levar poucos segundos. Não feche esta janela.</p>
        </div>
      </div>
    )
  } else if (formAberto) {
    corpo = (
      <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
        <Label htmlFor={`motivo-${nota.id}`}>Motivo do cancelamento <span className="text-destructive">*</span></Label>
        <Textarea
          id={`motivo-${nota.id}`}
          value={motivo}
          onChange={e => setMotivo(e.target.value)}
          rows={3}
          placeholder="Ex.: cliente desistiu da compra; valor errado na nota"
          className="bg-card"
        />
        <p className="text-[11px] text-muted-foreground">
          Fica registrado no MOVA com o seu nome e a hora. A SEFAZ recebe sempre a justificativa padrão &quot;Pedido cancelado&quot;.
        </p>
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
          {producao ? (
            <>
              <li>A NF {nota.numero} é cancelada na SEFAZ. Não tem volta.</li>
              <li>A venda fica sem número de NF e a moto volta a &quot;Ag. NF Saída&quot;: dá para emitir uma nota nova.</li>
              <li>Comissão, caixa e pagamentos não mudam.</li>
              <li>O cliente não recebe e-mail; o link do DANFE que ele já recebeu passa a mostrar a nota cancelada.</li>
            </>
          ) : (
            <li>Nota de homologação: é cancelada na SEFAZ de teste, e a venda não muda.</li>
          )}
        </ul>
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" wrap onClick={() => { setFormAberto(false); setErro('') }}>Voltar</Button>
          {/* Com texto grande, "cancelamento" sozinho passa da caixa. O @container do cartão, em rem, só dispara aí; o ícone some para dar espaço ao rótulo. */}
          <Button variant="destructive" size="sm" wrap onClick={() => executar('cancelar')} disabled={!motivo.trim()} className="gap-1 @max-[14rem]:[&_svg]:hidden">
            <FileX size={13} /> Confirmar cancelamento
          </Button>
        </div>
      </div>
    )
  } else if (extAberto) {
    corpo = (
      <div className="space-y-3 rounded-md border border-border p-3">
        <div className="space-y-1">
          <Label htmlFor={`contador-${nota.id}`}>Contador que fez o pedido <span className="text-destructive">*</span></Label>
          <Input id={`contador-${nota.id}`} value={contador} onChange={e => setContador(e.target.value)} placeholder="Ex.: Pablo / Escritório Contábil X" />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`motivo-ext-${nota.id}`}>Motivo <span className="text-destructive">*</span></Label>
          <Textarea id={`motivo-ext-${nota.id}`} value={motivo} onChange={e => setMotivo(e.target.value)} rows={2} placeholder="Ex.: venda desfeita, cliente desistiu" />
        </div>
        <p className="text-xs text-muted-foreground">
          Use só depois que o contador confirmar que a SEFAZ liberou. Fica registrado com o seu nome. Com a nota
          cancelada, a venda fica sem número de NF e a moto volta a &quot;Ag. NF Saída&quot;.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" wrap onClick={() => { setExtAberto(false); setErro('') }}>Voltar</Button>
          <Button variant="destructive" size="sm" wrap onClick={() => executar('extemporaneo')} disabled={!normalizarContador(contador).ok || !motivo.trim()} className="gap-1">
            <FileX size={13} /> Cancelar NF {nota.numero}
          </Button>
        </div>
      </div>
    )
  } else if (confirmarDescarte) {
    corpo = (
      <div className="space-y-2 rounded-md border border-input bg-muted p-3">
        <p className="text-xs text-foreground">
          O MOVA consulta a Nota Gateway antes. Se ela não tiver esta nota, a tentativa é descartada e a venda pode
          ter uma nova emissão. Se tiver, nada é descartado e o status dela é atualizado.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" size="sm" wrap onClick={() => setConfirmarDescarte(false)}>Voltar</Button>
          <Button variant="destructive" size="sm" wrap onClick={() => executar('descartar')} className="gap-1">
            <Trash2 size={13} /> Descartar tentativa
          </Button>
        </div>
      </div>
    )
  } else if (nota.status === 'Descartada') {
    corpo = (
      <div className="space-y-1 rounded-md border border-border bg-muted p-3">
        <p className="font-medium text-foreground wrap-anywhere">{nota.cancelamento?.motivo ?? 'Tentativa descartada'}</p>
        {nota.cancelamento && (
          <p className="text-xs text-muted-foreground">
            Descartada por {nota.cancelamento.por ?? '—'} em {diaEHoraBrt(nota.cancelamento.em)}. A venda pode ter uma nova emissão.
          </p>
        )}
      </div>
    )
  } else if (nota.status === 'Cancelada') {
    corpo = (
      <div className="space-y-1 rounded-md border border-border bg-muted p-3">
        <p className="flex items-center gap-1.5 font-medium text-foreground"><CheckCircle2 size={15} className="text-muted-foreground" /> NF {nota.numero} cancelada na SEFAZ</p>
        {registro}
        {deveDesfazerFaturamento(nota) && (
          <p className="text-xs text-foreground">
            A venda ficou sem NF e a moto voltou a <b>&quot;Ag. NF Saída&quot;</b>: a nota nova sai pelo botão <b>NF Saída</b> da venda.
          </p>
        )}
        {!producao && <p className="text-xs text-muted-foreground">Nota de homologação: a venda não mudou.</p>}
      </div>
    )
  } else if (nota.status === 'CancelamentoNegado') {
    corpo = (
      <div className="space-y-1.5 rounded-md border border-destructive/30 bg-destructive/10 p-3">
        <p className="flex items-center gap-1.5 font-medium text-destructive"><XCircle size={15} /> A SEFAZ recusou o cancelamento</p>
        <p className="text-xs text-destructive wrap-anywhere">{nota.motivoStatus ?? 'Sem motivo informado.'}</p>
        <p className="text-xs text-destructive">A NF {nota.numero} continua autorizada{producao ? ' e a venda continua faturada' : ''}.</p>
        {registro}
        {comDevolucao ? fraseDevolucao : situacao === 'disponivel' && limite && podeAdministrar ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-xs text-muted-foreground">Ainda dá para pedir de novo até {diaEHoraBrt(limite.toISOString())} (faltam {falta(limite)}).</p>
            <Button variant="outline" size="sm" wrap onClick={() => abrirForm(nota.cancelamento?.motivo)} className="gap-1 border-destructive/50 text-destructive hover:bg-destructive/10">
              <RefreshCw size={13} /> Tentar de novo
            </Button>
          </div>
        ) : situacao === 'fora_do_prazo' && podeAdministrar && <AvisoForaDoPrazo producao={producao} limite={limite} onRegistrar={abrirExtemporaneo} />}
      </div>
    )
  } else if (comDevolucao) {
    corpo = fraseDevolucao
  } else if (situacao === 'em_andamento') {
    corpo = (
      <div className="space-y-1.5 rounded-md border border-warning/30 bg-warning/10 p-3">
        <p className="flex items-center gap-1.5 font-medium text-warning"><Clock size={15} /> Cancelamento em andamento na SEFAZ</p>
        <p className="text-xs text-warning">A NF {nota.numero} ainda vale até a SEFAZ confirmar. Consulte de novo em instantes; não emita outra nota.</p>
        {registro}
        <div className="flex justify-end pt-1">{botaoConsultar}</div>
      </div>
    )
  } else if (situacao === 'disponivel' && limite && podeAdministrar) {
    corpo = (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-info/30 bg-info/10 p-3">
        <p className="text-xs text-info">Dá para cancelar até <b>{diaEHoraBrt(limite.toISOString())}</b> (faltam {falta(limite)}).</p>
        <Button variant="destructive" size="sm" wrap onClick={() => abrirForm()} className="gap-1">
          <FileX size={13} /> Cancelar NF
        </Button>
      </div>
    )
  } else if (situacao === 'fora_do_prazo') {
    corpo = podeAdministrar
      ? <AvisoForaDoPrazo producao={producao} limite={limite} onRegistrar={abrirExtemporaneo} />
      : <p className="text-xs text-muted-foreground">Prazo de cancelamento encerrado.</p>
  } else if (situacao === 'sem_data') {
    corpo = (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted p-3">
        <p className="text-xs text-foreground">A data de autorização desta nota ainda não foi gravada: consulte para ver o prazo de cancelamento.</p>
        {botaoConsultar}
      </div>
    )
  } else if (ehRecusada(nota.status)) {
    corpo = nota.motivoStatus && <p className="text-xs text-destructive wrap-anywhere">{nota.motivoStatus}</p>
  } else if (!ehFinal(nota.status)) {
    corpo = podeDescartarTentativa(nota, new Date()) && podeAdministrar ? (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted p-3">
        <p className="text-xs text-foreground">Parada em &quot;Enviando&quot; há {MINUTOS_PARA_DESCARTAR} minutos ou mais: se a nota não chegou à Nota Gateway, dá para descartar a tentativa e emitir de novo.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" wrap onClick={() => { setErro(''); setConfirmarDescarte(true) }} className="gap-1">
            <Trash2 size={13} /> Descartar tentativa
          </Button>
          {botaoConsultar}
        </div>
      </div>
    ) : <div className="flex justify-end">{botaoConsultar}</div>
  }

  return (
    <div className="@container space-y-2 rounded-md border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`${CLASSE_BASE_DO_SELO} ${selo.classes}`}>{selo.rotulo}</span>
        <span className={nota.status === 'Cancelada' ? 'font-medium text-muted-foreground line-through' : 'font-medium'}>
          {nota.numero ? `NF ${nota.numero} · série ${nota.serie}` : 'Sem número'}
        </span>
        <span className="text-xs text-muted-foreground">· {producao ? 'produção' : 'homologação'} · {diaEHoraBrt(nota.criadoEm)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <AutorizadaEmDaNf dataAutorizacao={nota.dataAutorizacao} />
        {nota.linkDanfe && (
          <a href={nota.linkDanfe} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-info hover:underline">
            <ExternalLink size={12} /> DANFE
          </a>
        )}
        {nota.linkXml && (
          <a href={nota.linkXml} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-info hover:underline">
            <FileDown size={12} /> XML
          </a>
        )}
        {nota.status === 'Autorizada' && podeAdministrar && (
          <button type="button" onClick={() => setCartaAberta(true)} className="flex items-center gap-1 text-primary-text hover:underline">
            <FilePen size={12} /> Carta de correção
          </button>
        )}
        <StatusNotaGatewayDaNf status={nota.status} />
      </div>
      {podeDevolverNf(papel) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted p-3">
          {/* A devolução viva já trava o cancelamento (frase acima); o diálogo abre na situação dela, sem pedir outra. */}
          {nota.devolucaoViva ? (
            <>
              <p className="text-xs text-foreground">Esta NF já tem devolução.</p>
              <Button variant="outline" size="sm" wrap onClick={() => setDevolvendo(true)} className="min-h-11 gap-1 sm:min-h-7"><Undo2 size={13} /> Ver devolução</Button>
            </>
          ) : devolucao.ok ? (
            <>
              <p className="text-xs text-foreground">Para desfazer a venda, peça a devolução.</p>
              <Button variant="outline" size="sm" wrap onClick={() => setDevolvendo(true)} className="min-h-11 gap-1 sm:min-h-7"><Undo2 size={13} /> Devolver NF</Button>
            </>
          ) : (
            <p className="text-xs text-foreground">{devolucao.erro}</p>
          )}
        </div>
      )}
      {(nota.status === 'Autorizada' || nota.status === 'Cancelada') && podeAdministrar && (
        <NfSaidaCartas nota={nota} formAberto={cartaAberta} onFecharForm={() => setCartaAberta(false)} />
      )}
      {corpo}
      {erro && <p className="whitespace-pre-line text-xs text-destructive wrap-anywhere">{erro}</p>}
      {devolvendo && <DevolucaoNfDialog nota={nota} onFechar={r => { setDevolvendo(false); if (r) onAtualizada({ ...nota, devolucaoViva: ehDevolucaoViva(r.status) }) }} />}
    </div>
  )
}

function AvisoForaDoPrazo({ producao, limite, onRegistrar }: { producao: boolean; limite: Date | null; onRegistrar: () => void }) {
  return (
    <div className="rounded-md border border-border">
      <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-border px-3 py-2">
        <span className="font-medium">Prazo de cancelamento encerrado</span>
        {limite && <span className="text-xs text-muted-foreground">{diaEHoraBrt(limite.toISOString())}</span>}
      </div>
      {producao ? (
        <div className="space-y-2 px-3 py-2.5">
          <p className="text-xs text-muted-foreground">
            Depois das 24h, o contador pede à SEFAZ que libere o cancelamento. Quando ele confirmar que a SEFAZ
            liberou, cancele por aqui: o pedido segue como no prazo normal.
          </p>
          <div className="flex justify-end">
            <Button variant="outline" size="sm" wrap onClick={onRegistrar} className="gap-1">
              <FileX size={13} /> Cancelar NF liberada pela SEFAZ
            </Button>
          </div>
        </div>
      ) : (
        <p className="px-3 py-2.5 text-xs text-muted-foreground">Nota de homologação, sem valor fiscal: não precisa fazer nada.</p>
      )}
    </div>
  )
}
