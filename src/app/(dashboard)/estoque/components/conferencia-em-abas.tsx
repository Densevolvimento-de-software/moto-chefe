'use client'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { descricaoDoIcms, rotuloDocumento, tipoPessoaDoDocumento } from '@/lib/documento'
import { LIMITE_OBSERVACAO_NF, observacaoDaNota } from '@/lib/nfe-observacoes'
import { avisosDaTributacao, CAMPOS_EDITAVEIS, ORIGENS, ROTULO_DO_CAMPO } from '@/lib/notagateway/tributacao-editada'
import { PARTES_RENAVE, type AnosDaNota } from '@/lib/notagateway/veiculo'
import type { EntradaDifal } from '@/lib/notagateway/difal'
import type { DadosTransporte } from '@/lib/notagateway/transporte'
import type { PreviaNfe } from '../../vendas/nfe-propria-actions'
import { TransporteForm } from './transporte-form'
import { DifalForm } from './difal-form'

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export const ROTULO_PAGAMENTO: Record<string, string> = {
  Dinheiro: 'Dinheiro',
  PagamentoInstantaneoPix: 'PIX',
  TransferenciaBancariaCarteiraDigital: 'Transferência',
  CartaoDeCredito: 'Cartão de crédito',
  CartaoDeDebito: 'Cartão de débito',
}

type Previa = Extract<PreviaNfe, { ok: true }>
type Resumo = NonNullable<Previa['resumo']>
type Tributacao = NonNullable<Previa['tributacao']>

const ABAS = [
  { id: 'venda', nome: 'Venda' },
  { id: 'comprador', nome: 'Comprador' },
  { id: 'moto', nome: 'Moto e tributação' },
  { id: 'entrega', nome: 'Entrega' },
  { id: 'difal', nome: 'DIFAL' },
  { id: 'observacao', nome: 'Observação' },
] as const
type AbaId = (typeof ABAS)[number]['id']

/** O que impede de emitir, por assunto. O rodapé e a marca de cada aba leem daqui, então as duas concordam. */
export type Faltas = {
  /** Campos do RENAVE que faltam (ciclomotor). */
  veiculo: number
  entrega: boolean
  difal: boolean
  ano: boolean
  /** Quem não administra reabriu uma recusa que pede RENAVE, ano ou DIFAL. */
  administracao: boolean
  /** O texto da observação passa do limite. */
  observacao: string | null
}

export const ID_DO_MOTIVO = 'motivo-emitir'

/** A frase que o Emitir mostra quando está desligado; nula, ele liga. Na ordem em que quem emite costuma corrigir. */
export function motivoDeNaoEmitir(f: Faltas, conferido: boolean): string | null {
  if (f.veiculo > 0) return `${f.veiculo === 1 ? 'Falta 1 campo' : `Faltam ${f.veiculo} campos`} nos dados do veículo: volte à etapa marcada.`
  if (f.entrega) return 'Complete o frete e o endereço de entrega na etapa Entrega antes de transmitir.'
  if (f.difal) return 'Informe a alíquota interna do estado do comprador antes de transmitir.'
  if (f.ano) return 'Informe o ano de fabricação e do modelo no passo Ano do veículo antes de transmitir.'
  if (f.administracao) return 'Peça à administração para o RENAVE, o ano ou o DIFAL desta nota.'
  if (f.observacao) return f.observacao
  if (!conferido) return 'Marque o Conferi para emitir.'
  return null
}

const campos = (n: number) => (n === 1 ? '1 campo' : `${n} campos`)

/** O Conferi lista o que a pessoa olha; com mudança na nota, acrescenta o que mudou. */
function textoDoConferi(extra: 'veiculo' | 'ano' | null, mudancas: number): string {
  const itens = ['cliente', 'moto', ...(extra === 'veiculo' ? ['dados do veículo'] : extra === 'ano' ? ['ano'] : []), 'valor', 'pagamentos']
  if (mudancas === 0) return `Conferi ${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}.`
  return `Conferi ${itens.join(', ')} e o que mudou nesta nota (${campos(mudancas)}).`
}

type Props = {
  resumo: Resumo
  vendaNumero: number
  comprador: Previa['correcao']['comprador']
  chassi: string | null
  tributacao: Tributacao
  /** Fora do ambiente de produção a NF não chega ao e-mail do comprador. */
  teste: boolean
  /** Venda já faturada na produção: as abas só mostram, e o Voltar ocupa o lugar do Emitir. */
  somenteLeitura: boolean
  /** Quem não administra reabriu uma recusa: observação, DIFAL, RENAVE e ano ficam com a administração (#535). */
  pedeAdministracao: boolean
  podeAdministrar: boolean
  /** Ano da nota que o passo do ano (ou o RENAVE) fixou; só com a opção `nf_ano_revisao`. */
  ano: AnosDaNota | null
  /** Ciclomotor: o resumo do RENAVE e a volta ao passo de cada parte. */
  veiculo: { faltamPorParte: Record<string, number>; onIr: (parte: number) => void } | null
  /** Faturamento direto: a entrega é preenchida aqui, no mesmo estado do passo da Entrega. */
  exigeEntrega: boolean
  transporte: DadosTransporte
  onTransporte: (atualizar: (anterior: DadosTransporte) => DadosTransporte) => void
  /** Presente quando a venda exige DIFAL (servidor). */
  difal: { dados: EntradaDifal; onChange: (atualizar: (anterior: EntradaDifal) => EntradaDifal) => void } | null
  observacao: { padrao: string; editada: string | null; aviso: string | null; onMudar: (texto: string | null) => void }
  conferiComo: 'veiculo' | 'ano' | null
  conferido: boolean
  onConferido: (conferido: boolean) => void
  faltas: Faltas
  motivo: string | null
  /** Notas anteriores da venda: rolam com a aba, acima do rodapé. */
  historico?: React.ReactNode
  /** "Emitir de outro jeito": mora no rodapé, logo acima do botão. */
  outrasFormas?: React.ReactNode
  /** O erro da última tentativa de emitir: fica no rodapé, junto do botão que o causou. */
  erro?: React.ReactNode
  /** O Emitir (ou o Voltar, quando a venda já tem NF). */
  acao: React.ReactNode
}

/**
 * Conferência da NF de saída em abas (#842, variante 1 do protótipo), com a chave `nf_tributacao_editavel` ligada no grupo que emite.
 * O estado todo fica na `NfePropriaPainel`: trocar de aba desmonta a anterior sem perder o que foi digitado. A tributação só se lê
 * aqui; o PR3b da #842 acrescenta a edição dos 5 campos, que entra no cartão "O que mudou" junto com a observação.
 */
export function ConferenciaEmAbas(p: Props) {
  const [aba, setAba] = useState<AbaId>('venda')
  const lista = useRef<HTMLDivElement>(null)
  const levarFoco = useRef(false)
  const visiveis = ABAS.filter(a => a.id !== 'difal' || p.difal)
  const atual = visiveis.some(a => a.id === aba) ? aba : 'venda'
  const posicao = visiveis.findIndex(a => a.id === atual)
  const anterior = visiveis[posicao - 1]
  const proxima = visiveis[posicao + 1]

  // O botão ← / → troca de aba e põe o foco no gatilho da aba nova, para quem usa o teclado não se perder.
  useEffect(() => {
    if (!levarFoco.current) return
    levarFoco.current = false
    lista.current?.querySelector<HTMLElement>('[role=tab][aria-selected=true]')?.focus()
  }, [atual])
  const irPara = (id: AbaId) => { levarFoco.current = true; setAba(id) }

  // O rodapé cobre o fim da área que rola: sem a altura dele no scroll-padding, o campo ou o cursor focado fica atrás dele.
  // A altura muda (cartão "O que mudou", erro, "Emitir de outro jeito" aberto), então acompanha o tamanho dele.
  const rodape = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = rodape.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let rolagem = el.parentElement
    while (rolagem && !/auto|scroll/.test(getComputedStyle(rolagem).overflowY)) rolagem = rolagem.parentElement
    if (!rolagem) return
    const alvo = rolagem
    const ajustar = () => alvo.style.setProperty('scroll-padding-bottom', `${el.offsetHeight}px`)
    ajustar()
    const observador = new ResizeObserver(ajustar)
    observador.observe(el)
    return () => { observador.disconnect(); alvo.style.removeProperty('scroll-padding-bottom') }
  }, [])

  const lida = observacaoDaNota(p.observacao.editada, p.observacao.padrao)
  const observacaoMudou = p.observacao.editada != null && !(lida.ok && lida.texto === p.observacao.padrao)
  const mudancas = observacaoMudou
    ? [{ rotulo: 'Observação', de: 'texto padrão', para: 'texto editado', desfazer: () => p.observacao.onMudar(null) }]
    : []

  // `administracao` não diz qual das três (RENAVE, ano, DIFAL) a administração tem de corrigir. Com a aba DIFAL na nota ela é a que leva
  // a marca; sem ela, o que sobra (RENAVE e ano) mora na aba Moto e tributação.
  const marca = (id: AbaId): 'erro' | 'mudanca' | null => {
    switch (id) {
      case 'moto': return p.faltas.veiculo > 0 || p.faltas.ano || (p.faltas.administracao && !p.difal) ? 'erro' : null
      case 'entrega': return p.faltas.entrega ? 'erro' : null
      case 'difal': return p.faltas.difal || p.faltas.administracao ? 'erro' : null
      case 'observacao': return p.faltas.observacao ? 'erro' : observacaoMudou ? 'mudanca' : null
      default: return null
    }
  }

  return (
    <>
      <Tabs value={atual} onValueChange={v => setAba(v as AbaId)} className="gap-0">
        {/* overflow-y-hidden tira a barra vertical que o sublinhado da aba (5px abaixo) criava; o pb devolve esse espaço. */}
        <div ref={lista} className="sticky top-0 z-10 -mx-4 overflow-x-auto overflow-y-hidden border-b border-border bg-popover px-4 pb-[5px]">
          {/* As setas ← e → trocam a aba junto com o foco (abas de ativação automática do WAI-ARIA); Home e End vão à primeira e à última. */}
          <TabsList variant="line" aria-label="Partes da nota" activateOnFocus className="group-data-horizontal/tabs:h-11">
            {visiveis.map(a => {
              const m = marca(a.id)
              return (
                <TabsTrigger key={a.id} value={a.id} className="px-3">
                  {a.nome}
                  {m && <span role="img" aria-label={m === 'erro' ? 'tem campo a corrigir' : 'tem mudança'} className={cn('size-2 rounded-full', m === 'erro' ? 'bg-destructive' : 'bg-warning')} />}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </div>

        <TabsContent value="venda" className="space-y-1 py-4"><AbaVenda {...p} /></TabsContent>
        <TabsContent value="comprador" className="space-y-1 py-4"><AbaComprador {...p} /></TabsContent>
        <TabsContent value="moto" className="space-y-1 py-4"><AbaMoto {...p} /></TabsContent>
        <TabsContent value="entrega" className="space-y-3 py-4"><AbaEntrega {...p} /></TabsContent>
        {p.difal && <TabsContent value="difal" className="space-y-3 py-4"><AbaDifal {...p} difal={p.difal} /></TabsContent>}
        <TabsContent value="observacao" className="space-y-2 py-4"><AbaObservacao {...p} /></TabsContent>
      </Tabs>

      <div className="flex justify-between gap-2 pb-2">
        {anterior ? <Button type="button" variant="outline" wrap className="min-h-11" onClick={() => irPara(anterior.id)}>← {anterior.nome}</Button> : <span />}
        {proxima && <Button type="button" variant="outline" wrap className="min-h-11" onClick={() => irPara(proxima.id)}>{proxima.nome} →</Button>}
      </div>

      {p.historico}

      {/* O que fecha a nota fica colado no fim da janela em toda aba: `mt-auto` o leva até lá quando a aba é curta, e o `sticky` o prende
          quando a aba rola por cima dele. A raiz (`min-h-full flex-col`) é a da `NfePropriaPainel`. */}
      <div ref={rodape} className="sticky bottom-0 z-10 mt-auto -mx-4 flex flex-col gap-2 border-t border-border bg-popover px-4 py-3">
        {mudancas.length > 0 && (
          <div role="group" aria-label="O que mudou nesta nota" className="rounded-lg border border-warning/45 bg-warning/5 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="font-medium">O que mudou nesta nota</p>
              <span className="rounded-full bg-warning/10 px-2 text-xs font-medium text-warning">{campos(mudancas.length)}</span>
            </div>
            {mudancas.map(m => (
              <div key={m.rotulo} className="flex items-center justify-between gap-2 pt-2 text-sm">
                <span className="min-w-0 wrap-anywhere">
                  <span className="text-muted-foreground">{m.rotulo}:</span> {m.de} <span aria-hidden="true">→</span><span className="sr-only"> mudou para </span> <b>{m.para}</b>
                </span>
                <Button type="button" variant="ghost" className="min-h-11 shrink-0" onClick={m.desfazer}>Desfazer<span className="sr-only"> {m.rotulo}</span></Button>
              </div>
            ))}
          </div>
        )}

        {!p.somenteLeitura && (
          <>
            <label className="flex cursor-pointer items-start gap-3 py-1">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={p.conferido} onChange={e => p.onConferido(e.target.checked)} />
              {textoDoConferi(p.conferiComo, mudancas.length)}
            </label>
            <p id={ID_DO_MOTIVO} aria-live="polite" className="min-h-5 text-sm text-muted-foreground">{p.motivo}</p>
          </>
        )}

        {p.erro}
        {p.outrasFormas}
        <div className="flex gap-2">{p.acao}</div>
      </div>
    </>
  )
}

/** Uma linha "rótulo e valor" das abas só leitura. */
function Linha({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)] gap-x-3 py-1 sm:grid-cols-[minmax(0,11rem)_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{rotulo}</dt>
      <dd className="wrap-anywhere whitespace-pre-line">{children}</dd>
    </div>
  )
}

const Nota = ({ children }: { children: React.ReactNode }) => <p className="pt-2 text-xs text-muted-foreground">{children}</p>

function AbaVenda({ resumo, vendaNumero }: Props) {
  return (
    <>
      <p className="font-medium">Venda nº {vendaNumero}</p>
      <dl>
        <Linha rotulo="Data de emissão">No momento do envio</Linha>
        <Linha rotulo="Presença">Presencial</Linha>
        <Linha rotulo="Valor">{brl(resumo.valor)}</Linha>
        <Linha rotulo="Pagamentos">
          {resumo.pagamentos.map((x, i) => (
            <span key={i} className="flex justify-between gap-3"><span>{ROTULO_PAGAMENTO[x.tipo] ?? x.tipo}</span><span className="tabular-nums">{brl(x.valor)}</span></span>
          ))}
        </Linha>
      </dl>
      <Nota>O valor e os pagamentos vêm da venda.</Nota>
    </>
  )
}

function AbaComprador({ resumo, comprador, teste, podeAdministrar }: Props) {
  const c = resumo.cliente
  return (
    <>
      <dl>
        <Linha rotulo="Nome">{c.nome}</Linha>
        <Linha rotulo={rotuloDocumento(comprador.clienteCpf)}>{c.documento}</Linha>
        <Linha rotulo="Endereço">{c.endereco}{resumo.interestadual && ' · venda para fora do estado'}</Linha>
        {tipoPessoaDoDocumento(comprador.clienteCpf) === 'juridica' && (
          <Linha rotulo="ICMS">{descricaoDoIcms(comprador.clienteIndicadorIe, comprador.clienteInscricaoEstadual)}</Linha>
        )}
      </dl>
      {c.email && !teste && <p className="text-muted-foreground wrap-anywhere">DANFE vai para {c.email}</p>}
      <Nota>{podeAdministrar ? 'Para mudar o comprador, edite a venda.' : 'Para mudar o comprador, peça à administração.'}</Nota>
    </>
  )
}

function AbaMoto({ resumo, chassi, tributacao, ano, veiculo }: Props) {
  const t = tributacao.padrao
  const valorDe = (campo: (typeof CAMPOS_EDITAVEIS)[number]) =>
    campo === 'origem' ? (ORIGENS.find(([v]) => v === t.origem)?.[1] ?? t.origem) : t[campo] || '—'
  return (
    <>
      <dl>
        <Linha rotulo="Produto">{resumo.produto.descricao}</Linha>
        {chassi && <Linha rotulo="Chassi">{chassi}</Linha>}
        {ano && <Linha rotulo="Ano fabricação/modelo">{ano.anoFabricacao}/{ano.anoModelo}</Linha>}
      </dl>
      <h3 className="pt-3 font-medium">Tributação</h3>
      <dl>
        {CAMPOS_EDITAVEIS.map(campo => <Linha key={campo} rotulo={ROTULO_DO_CAMPO[campo]}>{valorDe(campo)}</Linha>)}
        <Linha rotulo="CST do ICMS">{resumo.produto.cst}</Linha>
        <Linha rotulo="PIS">{resumo.tributos.pis}</Linha>
        <Linha rotulo="COFINS">{resumo.tributos.cofins}</Linha>
        {resumo.tributos.aproximado != null && <Linha rotulo="Tributos aproximados (IBPT)">{brl(resumo.tributos.aproximado)}</Linha>}
      </dl>
      {avisosDaTributacao(t, resumo.interestadual).map(a => <p key={a} className="border-l-2 border-l-warning pl-3 text-sm">{a}</p>)}
      {!tributacao.editavel && <Nota>Para mudar a tributação, peça à administração.</Nota>}
      {veiculo && (
        <div className="space-y-1 pt-3 text-sm">
          <p className="font-medium">Dados do veículo (RENAVE)</p>
          {PARTES_RENAVE.map((parte, i) => (
            <button key={parte.id} type="button" onClick={() => veiculo.onIr(i)} className="flex min-h-11 w-full items-center justify-between rounded-md px-2 py-1 text-left hover:bg-muted">
              <span>{parte.nome}</span>
              <span className={veiculo.faltamPorParte[parte.id] ? 'text-destructive' : 'text-success'}>{veiculo.faltamPorParte[parte.id] ? `faltam ${veiculo.faltamPorParte[parte.id]}` : 'completo'}</span>
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function AbaEntrega({ exigeEntrega, somenteLeitura, transporte, onTransporte }: Props) {
  if (!exigeEntrega) return <p className="text-muted-foreground">A nota sai sem frete.</p>
  if (somenteLeitura) return <p className="text-muted-foreground">Esta venda já tem NF: a entrega não muda aqui.</p>
  return <TransporteForm dados={transporte} onChange={onTransporte} />
}

function AbaDifal({ difal, somenteLeitura, pedeAdministracao }: Props & { difal: NonNullable<Props['difal']> }) {
  if (somenteLeitura || pedeAdministracao) {
    return (
      <>
        <dl>
          <Linha rotulo="Alíquota interna">{difal.dados.aliquotaInterna.trim() ? `${difal.dados.aliquotaInterna}%` : '—'}</Linha>
          <Linha rotulo="FCP">{difal.dados.fcp.trim() ? `${difal.dados.fcp}%` : '—'}</Linha>
        </dl>
        {pedeAdministracao && <Nota>Para mudar o DIFAL, peça à administração.</Nota>}
      </>
    )
  }
  return <DifalForm dados={difal.dados} onChange={difal.onChange} />
}

function AbaObservacao({ observacao, somenteLeitura, pedeAdministracao }: Props) {
  const texto = observacao.editada ?? observacao.padrao
  if (somenteLeitura || pedeAdministracao) {
    return (
      <>
        <p className="whitespace-pre-line text-sm text-muted-foreground">{texto}</p>
        {pedeAdministracao && <Nota>Para mudar a observação, peça à administração.</Nota>}
      </>
    )
  }
  const tamanho = texto.trim().length
  const passou = tamanho > LIMITE_OBSERVACAO_NF
  return (
    <>
      <Label htmlFor="observacao-nota">Observação da nota (vale só para esta nota)</Label>
      <Textarea
        id="observacao-nota" rows={10} value={texto} aria-invalid={passou || undefined}
        onChange={e => observacao.onMudar(e.target.value === observacao.padrao ? null : e.target.value)}
      />
      <p className={cn('text-xs', passou ? 'text-destructive' : 'text-muted-foreground')}>
        {tamanho.toLocaleString('pt-BR')} de {LIMITE_OBSERVACAO_NF.toLocaleString('pt-BR')} caracteres
      </p>
      {observacao.aviso && <p className="text-xs text-destructive">{observacao.aviso}</p>}
      {observacao.editada != null && (
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => observacao.onMudar(null)}>Voltar ao texto padrão</Button>
      )}
    </>
  )
}
