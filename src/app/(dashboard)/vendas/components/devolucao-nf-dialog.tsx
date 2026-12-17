'use client'
import { useEffect, useState } from 'react'
import { FileDown, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { CAMPOS_DIFAL, JA_EXISTE_DEVOLUCAO, LIMITE_MOTIVO, validarCampos, validarMotivo, type CamposFiscaisTela } from '@/lib/notagateway/devolucao'
import { diaEHoraBrt } from '@/lib/data-venda'
import { CLASSE_BASE_DO_SELO, ehDevolucaoViva, ehDuplicidade, ehFinal, ehRecusada, seloDoStatus } from '@/lib/notagateway/status'
import { moeda } from '@/lib/moeda'
import { consultarDevolucaoAction, descartarDevolucaoAction, previsualizarDevolucaoAction, transmitirDevolucaoAction, type DevolucaoResumo, type PreviaDevolucao } from '../devolucao-actions'
import type { NotaResumo } from '../nfe-propria-actions'
import { LinksDaNf } from './links-da-nf'
import { AutorizadaEmDaNf, StatusNotaGatewayDaNf } from './status-da-nf'

const FRASE_NUMERO_JA_USADO = 'O número desta nota já foi usado em outra. Peça a um Admin Geral para acertar a numeração da NF-e em Admin › Notas fiscais e transmita de novo. Se voltar a mesma recusa, é preciso pedir à Nota Gateway.'

/** A última devolução da NF, a que a tela mostra (a tentativa mais nova). */
const ultimaDe = (devolucoes: DevolucaoResumo[]) => [...devolucoes].sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))[0] ?? null

/** `onFechar` devolve a devolução que esta janela deixou (null se nada mudou): só então o cartão precisa de outro estado. */
export function DevolucaoNfDialog({ nota, onFechar }: { nota: NotaResumo; onFechar: (devolucao: DevolucaoResumo | null) => void }) {
  const [previa, setPrevia] = useState<PreviaDevolucao | null>(null)
  const [form, setForm] = useState<CamposFiscaisTela | null>(null)
  const [motivo, setMotivo] = useState('')
  // Motivo e CFOP mostram o erro junto do campo; `geral` (o resto do formulário e a resposta do servidor) fica no fim.
  const [erros, setErros] = useState<{ motivo?: string; cfop?: string; geral?: string }>({})
  const [enviando, setEnviando] = useState(false)
  const [resultado, setResultado] = useState<DevolucaoResumo | null>(null)
  // Sem resposta da action, não se sabe se a Nota Gateway recebeu: a tela não oferece transmitir de novo.
  const [envioIncerto, setEnvioIncerto] = useState(false)
  // Consultar e descartar travam a janela como o envio: Escape e Voltar esperam a resposta da Nota Gateway.
  const [agindo, setAgindo] = useState<'consultar' | 'descartar' | null>(null)
  const [confirmarDescarte, setConfirmarDescarte] = useState(false)

  useEffect(() => {
    let ativo = true
    previsualizarDevolucaoAction(nota.id)
      .then(r => { if (ativo) { setPrevia(r); if (r.ok) setForm(r.campos) } })
      .catch(() => { if (ativo) setPrevia({ ok: false, error: 'Não deu para abrir a devolução: feche e abra de novo.' }) })
    return () => { ativo = false }
  }, [nota.id])

  const ok = previa?.ok === true ? previa : null
  const ultima = resultado ?? (ok ? ultimaDe(ok.devolucoes) : null)
  const autorizada = ultima?.status === 'Autorizada'
  const recusada = !!ultima && ehRecusada(ultima.status)
  const andamento = !!ultima && !ehFinal(ultima.status)
  // Depois de uma ação, a situação é a da devolução que ela devolveu. O bloqueio da NF segue valendo; só "já existe" cai quando a devolução deixa de ser viva.
  const bloqueioDaAbertura = ok?.podeEmitir ?? null
  const bloqueio = resultado && bloqueioDaAbertura === JA_EXISTE_DEVOLUCAO && !ehDevolucaoViva(resultado.status) ? null : bloqueioDaAbertura
  const descartada = ultima?.status === 'Descartada'
  const selo = seloDoStatus(ultima?.status ?? '')
  const mostraForm = !!form && !autorizada && !andamento && !envioIncerto
  const ocupado = enviando || agindo !== null

  const fechar = () => onFechar(resultado)
  // A regra e a data são do servidor (resumoDe em devolucao-actions.ts): a tela não compara com o relógio do navegador.
  const podeDescartar = !!ultima && ultima.podeDescartar

  async function descartar() {
    if (!ultima) return
    setErros({})
    setAgindo('descartar')
    try {
      const r = await descartarDevolucaoAction(ultima.id)
      if (r.devolucao) setResultado(r.devolucao)
      if (!r.ok) setErros({ geral: r.error })
    } catch {
      setErros({ geral: 'Não deu para descartar agora. Consulte a devolução e tente de novo.' })
    } finally {
      setAgindo(null)
      setConfirmarDescarte(false)
    }
  }

  async function consultar() {
    if (!ultima) return
    setErros({})
    setAgindo('consultar')
    try {
      const r = await consultarDevolucaoAction(ultima.id)
      if (r.devolucao) setResultado(r.devolucao)
      if (!r.ok) setErros({ geral: r.error })
    } catch {
      setErros({ geral: 'Não deu para consultar a Nota Gateway agora. Consulte de novo em instantes.' })
    } finally {
      setAgindo(null)
    }
  }

  const mudar = (patch: Partial<CamposFiscaisTela>) => setForm(prev => (prev ? { ...prev, ...patch } : prev))
  const mudarDifal = (chave: keyof typeof CAMPOS_DIFAL, valor: string) =>
    setForm(prev => (prev ? { ...prev, difal: { ...prev.difal, [chave]: valor } } : prev))

  // Confere com as mesmas funções do servidor antes de enviar: erro de campo não chega à Nota Gateway.
  async function transmitir() {
    if (!form) return
    const m = validarMotivo(motivo)
    const c = validarCampos(form)
    if (!m.ok || !c.ok) {
      return setErros({
        motivo: m.ok ? undefined : m.erro,
        cfop: !c.ok && c.campo === 'cfop' ? c.erro : undefined,
        geral: !c.ok && !c.campo ? c.erro : undefined,
      })
    }
    setErros({})
    setEnviando(true)
    try {
      const r = await transmitirDevolucaoAction(nota.id, motivo, form)
      if (r.devolucao) setResultado(r.devolucao)
      // A recusa e a devolução ainda em andamento já têm bloco próprio na tela; só o resto vira mensagem de erro.
      const bloco = !!r.devolucao && (ehRecusada(r.devolucao.status) || !ehFinal(r.devolucao.status))
      if (!r.ok && !bloco) setErros({ geral: r.error })
    } catch {
      setEnvioIncerto(true)
      setErros({ geral: 'Não foi possível confirmar o envio. Feche e abra de novo para ver a situação da devolução.' })
    } finally {
      setEnviando(false)
    }
  }

  const erroMotivo = erros.motivo
  const erroCfop = erros.cfop
  const apagarErro = (c: 'motivo' | 'cfop') => setErros(prev => ({ ...prev, [c]: undefined }))

  const campo = (id: string, rotulo: string, valor: string, onChange: (v: string) => void, obrigatorio = false, erroCampo?: string) => (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}{obrigatorio && <span className="text-destructive"> *</span>}</Label>
      <Input id={id} value={valor} onChange={e => onChange(e.target.value)}
        aria-invalid={erroCampo ? true : undefined} aria-describedby={erroCampo ? `${id}-erro` : undefined} />
      {erroCampo && <p id={`${id}-erro`} role="alert" className="text-xs text-destructive">{erroCampo}</p>}
    </div>
  )

  return (
    <Dialog open onOpenChange={aberto => { if (!aberto && !ocupado) fechar() }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{autorizada || recusada ? `Devolução da NF ${nota.numero}` : `Devolver NF ${nota.numero}`}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{ok ? `${ok.original.cliente} · chassi ${ok.original.chassi ?? 'não informado'}` : 'Carregando a nota…'}</DialogDescription>
        </DialogHeader>

        {previa === null ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={14} className="animate-spin text-info motion-reduce:animate-none" /> Carregando a NF…</p>
        ) : !ok ? (
          <p className="text-sm text-destructive">{previa.ok ? '' : previa.error}</p>
        ) : (
          <div className="space-y-3">
            {/* A NF original só importa para quem vai transmitir: a grade segue o formulário. */}
            {mostraForm && !enviando && (
              <dl className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,8rem),1fr))] gap-2 rounded-md bg-muted p-3 text-sm wrap-anywhere sm:grid-cols-3">
                <div><dt className="text-xs text-muted-foreground">NF original</dt><dd className="font-medium">{ok.original.numero} · série {ok.original.serie}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Autorizada em</dt><dd className="font-medium">{ok.original.data}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Valor</dt><dd className="font-medium">{moeda(ok.original.valor)}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Cliente</dt><dd className="font-medium">{ok.original.cliente}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Chassi</dt><dd className="font-medium">{ok.original.chassi ?? 'não informado'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Emitente</dt><dd className="font-medium">{ok.original.emitente}</dd></div>
              </dl>
            )}

            {recusada && (
              <div className="space-y-1 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`${CLASSE_BASE_DO_SELO} ${selo.classes}`}>{selo.rotulo}</span>
                  <StatusNotaGatewayDaNf status={ultima.status} />
                </div>
                <p className="font-medium text-destructive">A devolução não foi autorizada.</p>
                <p className="text-xs text-destructive">{ultima.motivoStatus ?? 'Sem motivo informado.'}</p>
                {/* Na 539 os campos estão certos: o número é que já foi usado, e quem acerta a numeração é o Admin Geral. */}
                <p className="text-xs text-foreground">{ehDuplicidade({ status: ultima.status, motivoStatus: ultima.motivoStatus }) ? FRASE_NUMERO_JA_USADO : 'Corrija os campos e transmita de novo.'}</p>
                <p className="text-xs text-muted-foreground">Recusada em {diaEHoraBrt(ultima.enviandoDesde)}</p>
              </div>
            )}
            {autorizada && (
              <div className="space-y-2 rounded-md border border-success/30 bg-success/10 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`${CLASSE_BASE_DO_SELO} ${selo.classes}`}>{selo.rotulo}</span>
                  <p className="font-medium text-success">Devolução NF {ultima.numero} · série {ultima.serie}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <AutorizadaEmDaNf dataAutorizacao={ultima.dataAutorizacao} />
                  <StatusNotaGatewayDaNf status={ultima.status} />
                </div>
                <LinksDaNf linkDanfe={ultima.linkDanfe} linkXml={ultima.linkXml} rotuloDanfe="Baixar PDF (DANFE)" IconeDanfe={FileDown} classeExtra="sm:min-h-8 sm:w-auto" />
              </div>
            )}
            {descartada && (
              <p className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">
                A tentativa foi descartada: a Nota Gateway não a tem. Dá para transmitir de novo.
              </p>
            )}
            {andamento && (
              <div className="space-y-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
                <p>A Nota Gateway ainda não respondeu. Não transmita de novo: a devolução segue em andamento.</p>
                {confirmarDescarte ? (
                  <div className="space-y-2 rounded-md border border-input bg-card p-3">
                    <p className="text-xs text-foreground">
                      O MOVA consulta a Nota Gateway antes. Se ela não tiver esta devolução, a tentativa é descartada e dá para transmitir de novo.
                      Se tiver, nada é descartado e o status dela é atualizado.
                    </p>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={() => setConfirmarDescarte(false)} disabled={ocupado} className="h-11 sm:h-8">Manter tentativa</Button>
                      <Button variant="destructive" size="sm" onClick={descartar} disabled={ocupado} className="h-11 gap-1 sm:h-8">
                        <Trash2 size={13} /> Descartar tentativa
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap justify-end gap-2">
                    {podeDescartar && (
                      <Button variant="outline" size="sm" onClick={() => setConfirmarDescarte(true)} disabled={ocupado} className="h-11 gap-1 sm:h-8">
                        <Trash2 size={13} /> Descartar tentativa
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={consultar} disabled={ocupado} className="h-11 gap-1 sm:h-8">
                      <RefreshCw size={13} /> Consultar
                    </Button>
                  </div>
                )}
              </div>
            )}
            {bloqueio && !autorizada && <p className="rounded-md border border-border bg-muted p-3 text-sm text-foreground">{bloqueio}</p>}

            {mostraForm && form && !enviando && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="devolucao-motivo">Motivo da devolução <span className="text-destructive">*</span></Label>
                  <Textarea id="devolucao-motivo" rows={2} value={motivo} onChange={e => { setMotivo(e.target.value); apagarErro('motivo') }}
                    aria-invalid={erroMotivo ? true : undefined}
                    aria-describedby={erroMotivo ? 'devolucao-motivo-ajuda devolucao-motivo-erro' : 'devolucao-motivo-ajuda'} />
                  {erroMotivo && <p id="devolucao-motivo-erro" role="alert" className="text-xs text-destructive">{erroMotivo}</p>}
                  <p id="devolucao-motivo-ajuda" className="text-xs text-muted-foreground">Até {LIMITE_MOTIVO} caracteres. Sai na observação da nota de devolução.</p>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {campo('devolucao-natureza', 'Natureza da operação', form.natureza, v => mudar({ natureza: v }))}
                  {campo('devolucao-cfop', 'CFOP da devolução', form.cfop, v => { mudar({ cfop: v }); apagarErro('cfop') }, true, erroCfop)}
                  {campo('devolucao-cst-icms', 'CST do ICMS', form.cstIcms, v => mudar({ cstIcms: v }))}
                  {campo('devolucao-aliq-icms', 'Alíquota do ICMS (%)', form.aliquotaIcms, v => mudar({ aliquotaIcms: v }))}
                  {campo('devolucao-cst-pis', 'CST do PIS', form.cstPis, v => mudar({ cstPis: v }))}
                  {campo('devolucao-aliq-pis', 'Alíquota do PIS (%)', form.aliquotaPis, v => mudar({ aliquotaPis: v }))}
                  {campo('devolucao-cst-cofins', 'CST do COFINS', form.cstCofins, v => mudar({ cstCofins: v }))}
                  {campo('devolucao-aliq-cofins', 'Alíquota do COFINS (%)', form.aliquotaCofins, v => mudar({ aliquotaCofins: v }))}
                </div>
                {(Object.keys(form.difal) as (keyof typeof CAMPOS_DIFAL)[]).length > 0 && (
                  <div className="grid gap-3 rounded-md border border-dashed border-input p-3 sm:grid-cols-2">
                    <p className="text-xs font-medium text-muted-foreground sm:col-span-2">DIFAL (venda interestadual)</p>
                    {(Object.keys(form.difal) as (keyof typeof CAMPOS_DIFAL)[]).map(k =>
                      campo(`devolucao-difal-${k}`, CAMPOS_DIFAL[k], form.difal[k] ?? '', v => mudarDifal(k, v)))}
                  </div>
                )}
              </div>
            )}
            {ocupado && (
              <p className="flex items-center gap-2 rounded-md border border-border bg-muted p-3 text-sm text-foreground">
                <Loader2 size={14} className="animate-spin text-info motion-reduce:animate-none" />
                {enviando ? 'Enviando a devolução à Nota Gateway' : 'Consultando a Nota Gateway'}. Costuma levar poucos segundos. Não feche esta janela.
              </p>
            )}
            {erros.geral && <p role="alert" className="text-sm text-destructive">{erros.geral}</p>}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button variant="outline" wrap onClick={fechar} disabled={ocupado} className="min-h-11 sm:min-h-8">{autorizada || andamento || envioIncerto ? 'Fechar' : 'Voltar'}</Button>
          {ok && form && !autorizada && !andamento && !envioIncerto && (
            <Button wrap onClick={transmitir} disabled={enviando || !!bloqueio} className="min-h-11 sm:min-h-8">
              {enviando ? 'Transmitindo…' : recusada ? 'Corrigir e transmitir de novo' : 'Transmitir devolução'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
