'use client'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Pencil, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { descricaoDoIcms, rotuloDocumento, tipoPessoaDoDocumento } from '@/lib/documento'
import { LIMITE_OBSERVACAO_NF, observacaoDaNota } from '@/lib/nfe-observacoes'
import {
  aliquotaAoTrocarCodigo, avisosDaTributacao, CAMPOS_DO_IBS_CBS, CAMPOS_DO_ICMS, CAMPOS_DO_IPI_IBPT, CAMPOS_DO_PIS_COFINS, CAMPOS_DO_PRODUTO, ehPercentual,
  OBRIGATORIOS_SEM_REGRA, ORIGENS, PARES_DE_CODIGO, percentualParaDigitar, ROTULO_DO_CAMPO, type CampoEditavel,
} from '@/lib/notagateway/tributacao-editada'
import { num } from '@/lib/notagateway/payload'
import { tributosAproximados } from '@/lib/notagateway/tributacao'
import { ROTULO_DOS_VALORES } from '@/lib/notagateway/valores-da-nota'
import { LABEL_MEIO_PAGAMENTO } from '@/lib/pagamentos-entrada'
import { emLista } from '@/lib/texto'
import { PARTES_RENAVE, type AnosDaNota } from '@/lib/notagateway/veiculo'
import type { EntradaDifal } from '@/lib/notagateway/difal'
import type { DadosTransporte } from '@/lib/notagateway/transporte'
import type { PreviaNfe } from '../../vendas/nfe-propria-actions'
import { TransporteForm } from './transporte-form'
import { DifalForm } from './difal-form'
import { EditorDosValores } from './editor-dos-valores'
import { CartaoDoQueMudou, contagemDeCampos } from './cartao-do-que-mudou'
import type { LeituraDosValores, RascunhoDosValores } from './rascunho-valores'
import { valorParaTela, type LeituraDoRascunho, type RascunhoDaTributacao } from './rascunho-tributacao'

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
export type AbaId = (typeof ABAS)[number]['id']
export const nomeDaAba = (id: AbaId) => ABAS.find(a => a.id === id)?.nome ?? id

/**
 * As sub-abas da Tributação, dentro da aba Moto e tributação: uma por grupo de campos editáveis (#843, #844). Quem abre um grupo novo
 * acrescenta uma linha aqui e os campos dele na lista de `tributacao-editada.ts`; a barra e as marcas não mudam.
 */
const SUBABAS = [
  { id: 'produto', nome: 'Produto', campos: CAMPOS_DO_PRODUTO },
  { id: 'icms', nome: 'ICMS', campos: CAMPOS_DO_ICMS },
  { id: 'pis-cofins', nome: 'PIS/COFINS', campos: CAMPOS_DO_PIS_COFINS },
  { id: 'outros', nome: 'Outros', campos: CAMPOS_DO_IPI_IBPT },
  { id: 'ibscbs', nome: 'IBS/CBS', campos: CAMPOS_DO_IBS_CBS },
] as const satisfies readonly { id: string; nome: string; campos: readonly CampoEditavel[] }[]
type SubAbaId = (typeof SUBABAS)[number]['id']
const subAbaDoCampo = (campo: CampoEditavel) => SUBABAS.find(s => (s.campos as readonly CampoEditavel[]).includes(campo))?.id

type TipoDaMarca = 'erro' | 'preencher' | 'mudanca'
const ROTULO_DA_MARCA: Record<TipoDaMarca, string> = { erro: 'tem campo a corrigir', preencher: 'tem campo a preencher', mudanca: 'tem mudança' }

/** Triângulo de alerta para o que bloqueia (corrigir ou preencher), lápis para o que mudou: a cor sozinha não separa os dois (WCAG 1.4.1). */
function Marca({ tipo }: { tipo: TipoDaMarca | null }) {
  if (!tipo) return null
  return (
    <span role="img" aria-label={ROTULO_DA_MARCA[tipo]} className={tipo === 'mudanca' ? 'text-warning' : 'text-destructive'}>
      {tipo === 'mudanca' ? <Pencil className="size-3.5" /> : <TriangleAlert className="size-3.5" />}
    </span>
  )
}

/** O que impede de emitir, por assunto. O rodapé e a marca de cada aba leem daqui, então as duas concordam. */
export type Faltas = {
  /** Campos do RENAVE que faltam (ciclomotor). */
  veiculo: number
  /** O que o valor e os pagamentos digitados têm de errado (#1037). */
  valores: string | null
  /** Rótulo dos campos da tributação que o rascunho deixou inválidos. */
  tributacao: string[]
  /** Rótulo dos obrigatórios que a nota de um CNPJ sem regra fiscal ainda não tem (#848). */
  aPreencher: string[]
  entrega: boolean
  difal: boolean
  ano: boolean
  /** Quem não administra reabriu uma recusa que pede RENAVE, ano ou DIFAL. */
  administracao: boolean
  /** O texto da observação passa do limite. */
  observacao: string | null
}

export const ID_DO_MOTIVO = 'motivo-emitir'

/**
 * A frase que o Emitir mostra quando está desligado; nula, ele liga. Na ordem em que quem emite costuma corrigir.
 * `abaDoVeiculo`: na recusa não há etapa para voltar, então as frases do veículo e do ano apontam a aba onde se preenche.
 */
export function motivoDeNaoEmitir(f: Faltas, conferido: boolean, abaDoVeiculo?: string): string | null {
  if (f.veiculo > 0) return `${f.veiculo === 1 ? 'Falta 1 campo' : `Faltam ${f.veiculo} campos`} nos dados do veículo: ${abaDoVeiculo ? `preencha na aba ${abaDoVeiculo}` : 'volte à etapa marcada'}.`
  if (f.valores) return f.valores
  if (f.aPreencher.length > 0) return `Preencha a tributação para emitir: ${emLista(f.aPreencher)}.`
  if (f.tributacao.length > 0) return `Corrija antes de emitir: ${emLista(f.tributacao)}.`
  if (f.entrega) return 'Complete o frete e o endereço de entrega na etapa Entrega antes de transmitir.'
  if (f.difal) return 'Informe a alíquota interna do estado do comprador antes de transmitir.'
  if (f.ano) return abaDoVeiculo ? `Informe o ano de fabricação e do modelo na aba ${abaDoVeiculo} antes de reenviar.` : 'Informe o ano de fabricação e do modelo no passo Ano do veículo antes de transmitir.'
  if (f.administracao) return 'Peça à administração para o RENAVE, o ano ou o DIFAL desta nota.'
  if (f.observacao) return f.observacao
  if (!conferido) return 'Marque o Conferi para emitir.'
  return null
}

/** O Conferi lista o que a pessoa olha; com mudança na nota, acrescenta o que mudou (na nota sem regra, a tributação preenchida). */
function textoDoConferi(extra: 'veiculo' | 'ano' | null, mudancas: number, semRegra: boolean): string {
  const itens = ['cliente', 'moto', ...(extra === 'veiculo' ? ['dados do veículo'] : extra === 'ano' ? ['ano'] : []), 'valor', 'pagamentos']
  if (mudancas === 0) return `Conferi ${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}.`
  return `Conferi ${itens.join(', ')} e ${semRegra ? 'a tributação preenchida' : 'o que mudou'} nesta nota (${contagemDeCampos(mudancas)}).`
}

type Mudanca = {
  chave: string; rotulo: string; de: string; para: string; aviso?: string
  /** Campo que a nota sem regra leva sem padrão: o cartão o põe em "Preenchido nesta nota", sem "de". */
  preenchido?: boolean
  /** Falta na linha que a pessoa não digitou (a alíquota que a troca do código tira): quem a desfaz é o "Desfazer" da linha de `junto`. */
  desfazer?: () => void
  /** A chave da linha que leva esta junto quando é desfeita. */
  junto?: string
  /** Valor e pagamentos da nota (#1037): não têm "Desfazer" por linha, voltam juntos num só, senão a soma deixaria de fechar. */
  dosValores?: boolean
}

/** Os avisos de cada campo, para a nota que vai (o padrão com o digitado por cima): a aba os mostra junto do campo, e o cartão, junto do "de → para". */
function avisosDaNota(p: Pick<Props, 'tributacao' | 'edicao' | 'resumo'>): ReturnType<typeof avisosDaTributacao> {
  const lida = p.edicao.leitura.conferida
  return avisosDaTributacao({ ...p.tributacao.padrao, ...lida }, {
    interestadual: p.resumo.interestadual, regime: p.tributacao.regime, icmsEditado: lida?.cstIcms !== undefined || lida?.aliquotaIcms !== undefined,
  })
}

/** As seções do cartão "O que mudou": só a nota sem regra as separa, e a observação fica solta no fim. */
const SECOES_DO_CARTAO = ['Preenchido nesta nota', 'Da ficha da moto', null] as const
const secaoDoCartao = (m: Mudanca, semRegra: boolean): (typeof SECOES_DO_CARTAO)[number] =>
  !semRegra || m.chave === 'observacao' || m.dosValores ? null : m.preenchido ? 'Preenchido nesta nota' : 'Da ficha da moto'

/** Valor e pagamentos da nota como o cartão os escreve, pela mesma conta do registro do envio (`mudancasDosValores`). */
const linhasDosValores = (leitura: LeituraDosValores): Mudanca[] => leitura.mudancas.map(m => ({
  chave: m.campo, rotulo: ROTULO_DOS_VALORES[m.campo], dosValores: true,
  de: m.campo === 'valor' ? brl(Number(m.de)) : m.de ?? '',
  para: m.campo !== 'valor' ? m.para : Number(m.para) > 0 ? brl(Number(m.para)) : 'vazio',
}))

/**
 * O aviso da nota de um CNPJ sem regra fiscal (#848): em toda aba, diz quantos obrigatórios faltam e leva ao primeiro.
 * `corrigir`: campos com erro. `falta` não os conta (o rascunho os tira de `aPreencher`), então "Tudo preenchido" só vale sem nenhum.
 */
function FaixaSemRegra({ falta, corrigir, onPreencher }: { falta: number; corrigir: number; onPreencher?: () => void }) {
  const situacao = [
    falta === 1 ? 'Falta 1 campo.' : falta > 1 ? `Faltam ${falta} campos.` : null,
    corrigir === 1 ? 'Corrija o campo marcado.' : corrigir > 1 ? 'Corrija os campos marcados.' : null,
  ].filter(Boolean).join(' ') || 'Tudo preenchido.'
  return (
    <div role="group" aria-label="Este CNPJ não tem regra fiscal" className="mt-3 flex gap-2.5 rounded-lg border border-warning/45 bg-warning/5 p-3 text-sm">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
      <div>
        <p className="font-medium">Este CNPJ não tem regra fiscal</p>
        <p>A tributação desta nota é preenchida aqui e vale só para ela. Nenhuma regra é criada. {situacao}</p>
        {falta > 0 && onPreencher && <Button type="button" variant="outline" wrap className="mt-2 min-h-11" onClick={onPreencher}>Preencher a tributação</Button>}
      </div>
    </div>
  )
}

/** "de → para" do cartão, com a frase para o leitor de tela (a seta sozinha não diz nada). */
export function DePara({ de, para }: { de: string; para: string }) {
  return <>{de} <span aria-hidden="true">→</span><span className="sr-only"> mudou para </span> <b>{para}</b></>
}

/** O selo do que a SEFAZ apontou: o grupo da recusa de hoje e o título da Tributação, nas abas, mostram o mesmo. */
export const SeloCorrigirAqui = () => (
  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary-text">Corrigir aqui</span>
)

/** A recusa da nota nas abas (#842, PR3c): a faixa, o que corrigir em cada aba e o rodapé que reenvia. Quem monta é a `RecusaEmAbas`. */
export type RecusaNasAbas = {
  /** Entre a lista de abas e o conteúdo, em toda aba. Recebe a função que abre uma aba e põe o foco no primeiro campo dela. */
  faixa: (irParaCampo: (aba: AbaId) => void) => React.ReactNode
  abaInicial: AbaId
  /** Abas onde a SEFAZ apontou o que corrigir: levam a marca "tem campo a corrigir". */
  apontadas: AbaId[]
  /** O que a recusa acrescenta ao fim da aba; na aba Comprador troca as linhas só leitura pelo formulário. */
  extra: Partial<Record<AbaId, React.ReactNode>>
  /**
   * A Tributação da nota na recusa (#847): `apontada` põe o selo "Corrigir aqui" no título (para quem a edita); `campo` é o que a SEFAZ
   * apontou, onde o "Corrigir em ..." leva o foco. Sem campo, o foco vai ao primeiro da Tributação.
   */
  tributacao?: { apontada: boolean; campo: CampoEditavel | null }
  /** No lugar do cartão "O que mudou": na recusa o cartão só mostra o que vai junto no reenvio; desfazer é pelo "Voltar" do campo. */
  cartao: React.ReactNode
  /** No lugar do Conferi: a SEFAZ já apontou o erro, então não há o que conferir de novo. */
  rodape: React.ReactNode
  /** O DIFAL se edita só onde a recusa o pede (a correção do comprador); nas outras recusas a aba só mostra. */
  difalSomenteLeitura: boolean
}

export type PropsDaConferencia = Props

type Props = {
  resumo: Resumo
  vendaNumero: number
  comprador: Previa['correcao']['comprador']
  chassi: string | null
  tributacao: Tributacao
  /** A tributação digitada e o que a nota leva de diferente; o estado mora no painel, aqui só se mostra e se avisa a mudança. */
  edicao: {
    digitado: RascunhoDaTributacao
    leitura: LeituraDoRascunho
    onMudar: (campo: CampoEditavel, texto: string) => void
    onVoltar: (campo: CampoEditavel) => void
  }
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
  /** O valor e os pagamentos desta nota (#1037); o estado mora no painel. `onMudar(null)` volta ao da venda. */
  valores: { leitura: LeituraDosValores; onMudar: (rascunho: RascunhoDosValores | null) => void }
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
  /** A nota foi recusada e a janela mostra a correção nas abas. */
  recusa?: RecusaNasAbas
}

/** Quem muda o valor e os pagamentos desta nota: quem edita a tributação, com a venda ainda sem NF. */
const editaOsValores = (p: Pick<Props, 'tributacao' | 'somenteLeitura'>) => p.tributacao.editavel && !p.somenteLeitura

/**
 * Conferência da NF de saída em abas (#842, variante 1 do protótipo), com a chave `nf_tributacao_editavel` ligada no grupo que emite.
 * O estado todo fica na `NfePropriaPainel`: trocar de aba desmonta a anterior sem perder o que foi digitado. Quem administra edita aqui
 * os 5 campos da tributação (só para esta nota); o que difere do padrão entra no cartão "O que mudou" junto com a observação.
 */
export function ConferenciaEmAbas(p: Props) {
  const [aba, setAba] = useState<AbaId>(p.recusa?.abaInicial ?? 'venda')
  // A sub-aba da Tributação mora aqui e não na aba Moto: o "Corrigir em ..." da recusa a troca antes de pôr o foco no campo apontado.
  // A recusa que já abre em Moto e tributação começa na sub-aba do campo que a SEFAZ apontou, e não na primeira.
  const [subAba, setSubAba] = useState<SubAbaId>(() => {
    const campo = p.recusa?.abaInicial === 'moto' ? p.recusa.tributacao?.campo : null
    return (campo && subAbaDoCampo(campo)) || 'produto'
  })
  const raiz = useRef<HTMLDivElement>(null)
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

  // O botão "Corrigir em ..." da faixa da recusa abre a aba e põe o foco no primeiro campo dela. O pedido é um contador, e não
  // um sinal: com a aba já aberta o estado dela não muda, e o foco tem de ir ao campo mesmo assim.
  const [pedidoDeCampo, setPedidoDeCampo] = useState(0)
  // O campo da Tributação que a SEFAZ apontou: só vale quando o botão leva à aba Moto e tributação.
  const campoDoFoco = useRef<CampoEditavel | null>(null)
  const irParaCampo = (id: AbaId, campo?: CampoEditavel) => {
    campoDoFoco.current = id === 'moto' ? campo ?? p.recusa?.tributacao?.campo ?? null : null
    const subDoCampo = campoDoFoco.current && subAbaDoCampo(campoDoFoco.current)
    if (subDoCampo) setSubAba(subDoCampo)
    setAba(id)
    setPedidoDeCampo(n => n + 1)
  }
  useEffect(() => {
    if (pedidoDeCampo === 0) return
    // O painel da aba escolhida, e não o primeiro da lista: na troca o da aba anterior ainda está no DOM, no fim da animação.
    const tabId = raiz.current?.querySelector('[role=tab][aria-selected=true]')?.id
    const painel = tabId ? raiz.current?.querySelector(`[role=tabpanel][aria-labelledby="${tabId}"]`) : null
    const apontado = campoDoFoco.current ? painel?.querySelector<HTMLElement>(`#tributacao-${campoDoFoco.current}:not(:disabled)`) : null
    const alvo = apontado ?? painel?.querySelector<HTMLElement>('input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')
    alvo?.focus()
  }, [pedidoDeCampo])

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
  const { mudados, aPreencher } = p.edicao.leitura
  const semRegra = p.tributacao.semRegra
  const avisos = avisosDaNota(p)
  const dosValores = editaOsValores(p) ? linhasDosValores(p.valores.leitura) : []
  // No celular o cartão fica recolhido, e volta a recolher quando um campo entra em edição.
  const [cartaoAberto, setCartaoAberto] = useState(false)
  const linhas: Mudanca[] = [
    ...dosValores,
    ...mudados.map(m => {
      // Campo que a pessoa não digitou só entra aqui porque o código do par mudou (a alíquota que a nota deixa de usar) ou porque a classificação
      // do IBS/CBS mudou (o CST que ela esvazia): o "Desfazer" do código, ou da classificação, o leva junto.
      const junto = p.edicao.digitado[m.campo] === undefined
        ? (m.campo === 'cstIbsCbs' ? 'classTribIbsCbs' : PARES_DE_CODIGO.find(par => par.aliquota === m.campo)?.cst)
        : undefined
      return {
        chave: m.campo, rotulo: m.rotulo, de: m.de, para: m.para, junto, desfazer: junto ? undefined : () => p.edicao.onVoltar(m.campo), preenchido: m.preenchido,
        // O aviso do campo também vai no cartão, para quem confere a nota ver que a SEFAZ pode recusar.
        aviso: avisos[m.campo]?.join(' '),
      }
    }),
    ...(observacaoMudou ? [{ chave: 'observacao', rotulo: 'Observação', de: 'texto padrão', para: 'texto editado', desfazer: () => p.observacao.onMudar(null) }] : []),
  ]
  // Na ordem em que o cartão mostra as linhas (seção por seção), e não na dos campos: o cartão e o foco do "Desfazer" leem esta lista só,
  // então o índice de uma linha aqui é a posição do botão dela no cartão. Com regra, só há uma seção e a ordem é a dos campos.
  const mudancas = SECOES_DO_CARTAO.flatMap(secao => linhas.filter(m => secaoDoCartao(m, semRegra) === secao))

  // O "Desfazer" some junto com a linha dele: sem isto o foco cairia na página e quem usa o teclado perderia o lugar. Vai ao "Desfazer" que
  // ocupou o lugar da linha; se era a última, ao anterior; se o cartão sumiu, ao Conferi.
  const cartao = useRef<HTMLDivElement>(null)
  const conferi = useRef<HTMLInputElement>(null)
  const focoDoDesfazer = useRef<{ indice: number; restantes: number } | null>(null)
  // Só as linhas com botão contam para o lugar do foco, e as que saem junto com esta (a alíquota do código) não ficam.
  const desfazerLinha = (i: number) => {
    const m = mudancas[i]
    // Desfazer o código leva a alíquota do par junto (`voltarTributacao`), com ou sem "Desfazer" próprio.
    const doPar = PARES_DE_CODIGO.find(par => par.cst === m.chave)?.aliquota
    focoDoDesfazer.current = {
      indice: mudancas.slice(0, i).filter(x => x.desfazer).length,
      restantes: mudancas.filter(x => x.chave !== m.chave && x.junto !== m.chave && x.chave !== doPar).length,
    }
    m.desfazer?.()
  }
  // Um "Desfazer" só para valor e pagamentos. Com outros campos no cartão ele fica junto das duas linhas, para não parecer que desfaz tudo.
  // Na recusa o cartão só mostra: a volta é pelo "Voltar ao que está na venda", junto do aviso.
  const desfazerValores = !p.recusa && dosValores.length > 0 && (
    <Button type="button" variant="ghost" className="min-h-11 shrink-0" onClick={() => { p.valores.onMudar(null); conferi.current?.focus() }}>
      {dosValores.length === 2 ? 'Desfazer os dois' : 'Desfazer'}
      <span className="sr-only"> {dosValores.length === 2 ? 'valor e pagamentos' : dosValores[0].chave}</span>
    </Button>
  )
  const soValores = dosValores.length === mudancas.length
  useEffect(() => {
    const alvo = focoDoDesfazer.current
    focoDoDesfazer.current = null
    if (!alvo || alvo.restantes !== mudancas.length) return
    const botoes = cartao.current?.querySelectorAll<HTMLElement>('button[data-desfazer-linha]')
    if (botoes?.length) botoes[Math.min(alvo.indice, botoes.length - 1)].focus()
    else conferi.current?.focus()
  }, [mudancas.length])

  // `administracao` não diz qual das três (RENAVE, ano, DIFAL) a administração tem de corrigir. Com a aba DIFAL na nota ela é a que leva
  // a marca; sem ela, o que sobra (RENAVE e ano) mora na aba Moto e tributação.
  const marca = (id: AbaId): TipoDaMarca | null => {
    if (p.recusa?.apontadas.includes(id)) return 'erro'
    switch (id) {
      case 'moto':
        if (p.faltas.veiculo > 0 || p.faltas.tributacao.length > 0 || p.faltas.ano || (p.faltas.administracao && !p.difal)) return 'erro'
        if (p.faltas.aPreencher.length > 0) return 'preencher'
        return mudados.length > 0 ? 'mudanca' : null
      case 'venda': return p.faltas.valores ? 'erro' : dosValores.length ? 'mudanca' : null
      case 'entrega': return p.faltas.entrega ? 'erro' : null
      case 'difal': return p.faltas.difal || p.faltas.administracao ? 'erro' : null
      case 'observacao': return p.faltas.observacao ? 'erro' : observacaoMudou ? 'mudanca' : null
      default: return null
    }
  }

  return (
    <>
      <Tabs
        ref={raiz} value={atual} onValueChange={v => setAba(v as AbaId)} className="gap-0"
        onFocus={e => { if ((e.target as Element).matches('input, select, textarea')) setCartaoAberto(false) }}
      >
        {/* overflow-y-hidden tira a barra vertical que o sublinhado da aba (5px abaixo) criava; o pb devolve esse espaço. */}
        <div ref={lista} className="sticky top-0 z-10 -mx-4 overflow-x-auto overflow-y-hidden border-b border-border bg-popover px-4 pb-[5px]">
          {/* As setas ← e → trocam a aba junto com o foco (abas de ativação automática do WAI-ARIA); Home e End vão à primeira e à última. */}
          <TabsList variant="line" aria-label="Partes da nota" activateOnFocus className="group-data-horizontal/tabs:h-11">
            {visiveis.map(a => {
              const m = marca(a.id)
              return (
                <TabsTrigger key={a.id} value={a.id} className="px-3">
                  {a.nome}
                  <Marca tipo={m} />
                </TabsTrigger>
              )
            })}
          </TabsList>
        </div>

        {p.recusa?.faixa(irParaCampo)}
        {semRegra && !p.recusa && !p.somenteLeitura && (
          <FaixaSemRegra falta={aPreencher.length} corrigir={p.faltas.tributacao.length} onPreencher={atual === 'moto' ? undefined : () => irParaCampo('moto', aPreencher[0])} />
        )}

        <TabsContent value="venda" className="space-y-1 py-4"><AbaVenda {...p} />{p.recusa?.extra.venda}</TabsContent>
        <TabsContent value="comprador" className="space-y-1 py-4">{p.recusa?.extra.comprador ?? <AbaComprador {...p} />}</TabsContent>
        <TabsContent value="moto" className="space-y-1 py-4"><AbaMoto {...p} avisos={avisos} subAba={subAba} onSubAba={setSubAba} />{p.recusa?.extra.moto}</TabsContent>
        <TabsContent value="entrega" className="space-y-3 py-4"><AbaEntrega {...p} />{p.recusa?.extra.entrega}</TabsContent>
        {p.difal && <TabsContent value="difal" className="space-y-3 py-4"><AbaDifal {...p} difal={p.difal} />{p.recusa?.extra.difal}</TabsContent>}
        <TabsContent value="observacao" className="space-y-2 py-4"><AbaObservacao {...p} />{p.recusa?.extra.observacao}</TabsContent>
      </Tabs>

      <div className="flex justify-between gap-2 pb-2">
        {anterior ? <Button type="button" variant="outline" wrap className="min-h-11" onClick={() => irPara(anterior.id)}>← {anterior.nome}</Button> : <span />}
        {proxima && <Button type="button" variant="outline" wrap className="min-h-11" onClick={() => irPara(proxima.id)}>{proxima.nome} →</Button>}
      </div>

      {p.historico}

      {/* O que fecha a nota fica colado no fim da janela em toda aba: `mt-auto` o leva até lá quando a aba é curta, e o `sticky` o prende
          quando a aba rola por cima dele. A raiz (`min-h-full flex-col`) é a da `NfePropriaPainel`. O rodapé não passa de 60% da janela:
          só a parte de cima (cartão, erro, "Emitir de outro jeito") encolhe e rola por dentro; o Conferi, o motivo de o Emitir estar
          desligado e o Emitir ficam de fora dela e à vista, por maior que seja o cartão ou o erro da NG. */}
      <div ref={rodape} className="sticky bottom-0 z-10 mt-auto -mx-4 flex max-h-[60dvh] flex-col gap-2 border-t border-border bg-popover px-4 py-3">
        <div className="min-h-0 space-y-2 overflow-y-auto empty:hidden">
          {/* A recusa traz o cartão só da tributação; com valor ou pagamento mudado, é o mesmo cartão da conferência, sem os botões. */}
          {p.recusa && dosValores.length === 0 ? p.recusa.cartao : mudancas.length > 0 && (
            <CartaoDoQueMudou total={mudancas.length} aberto={cartaoAberto} onAbrir={setCartaoAberto} desfazer={soValores && desfazerValores} cartaoRef={cartao}>
              {SECOES_DO_CARTAO.filter(secao => mudancas.some(m => secaoDoCartao(m, semRegra) === secao)).map(secao => (
                <Fragment key={secao ?? 'todas'}>
                  {secao && <p className="pt-3 text-xs font-semibold">{secao}</p>}
                  {mudancas.map((m, i) => secaoDoCartao(m, semRegra) === secao && (
                    <div key={m.chave} className="pt-2 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 wrap-anywhere">
                          <span className="text-muted-foreground">{m.rotulo}:</span> {m.preenchido ? <b>{m.para}</b> : <DePara de={m.de} para={m.para} />}
                        </span>
                        {m.desfazer && !p.recusa && (
                          <Button type="button" variant="ghost" data-desfazer-linha className="min-h-11 shrink-0" onClick={() => desfazerLinha(i)}>
                            Desfazer<span className="sr-only"> {m.rotulo}</span>
                          </Button>
                        )}
                      </div>
                      {m.aviso && <p className="border-l-2 border-l-warning pl-3 text-xs">{m.aviso}</p>}
                      {!soValores && m.chave === dosValores.at(-1)?.chave && <div className="flex justify-end">{desfazerValores}</div>}
                    </div>
                  ))}
                </Fragment>
              ))}
            </CartaoDoQueMudou>
          )}
          {p.erro}
          {p.outrasFormas}
        </div>

        {!p.somenteLeitura && (p.recusa ? p.recusa.rodape : (
          <label className="flex cursor-pointer items-start gap-3 py-1">
            <input ref={conferi} type="checkbox" className="mt-0.5 size-5 shrink-0 accent-primary" checked={p.conferido} onChange={e => p.onConferido(e.target.checked)} />
            {textoDoConferi(p.conferiComo, mudancas.length, semRegra && dosValores.length === 0)}
          </label>
        ))}
        {!p.somenteLeitura && <p id={ID_DO_MOTIVO} aria-live="polite" className="min-h-5 text-sm text-muted-foreground">{p.motivo}</p>}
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

function AbaVenda(p: Props) {
  const { resumo, vendaNumero, tributacao, somenteLeitura, valores, recusa } = p
  const edita = editaOsValores(p)
  const { mudancas, tela, venda, valor } = valores.leitura
  // Quem não edita vê o que a nota vai levar: a edição da recusa em aberto, que o servidor reaplica no reenvio (#1037).
  const guardados = !edita && !somenteLeitura && mudancas.length > 0
  return (
    <>
      <p className="font-medium">Venda nº {vendaNumero}</p>
      <dl>
        <Linha rotulo="Data de emissão">No momento do envio</Linha>
        <Linha rotulo="Presença">Presencial</Linha>
        {!edita && (
          <>
            {guardados && <Linha rotulo="Valor da venda">{brl(venda.valor)}</Linha>}
            <Linha rotulo={guardados ? 'Valor da nota' : 'Valor'}>{guardados ? <b>{brl(valor)}</b> : brl(resumo.valor)}</Linha>
            <Linha rotulo="Pagamentos">
              {guardados
                ? tela.pagamentos.map((x, i) => <LinhaDePagamento key={i} forma={LABEL_MEIO_PAGAMENTO[x.tipo] ?? x.tipo} valor={Number(x.valor)} />)
                : resumo.pagamentos.map((x, i) => <LinhaDePagamento key={i} forma={ROTULO_PAGAMENTO[x.tipo] ?? x.tipo} valor={x.valor} />)}
            </Linha>
          </>
        )}
      </dl>
      {edita
        ? <EditorDosValores leitura={valores.leitura} onMudar={valores.onMudar} naRecusa={!!recusa} />
        : (
          <>
            {guardados && mudancas.some(m => m.campo === 'valor') && (
              <p className="mt-3 border-l-2 border-border pl-2.5 text-sm text-muted-foreground">A administração mudou o valor só nesta nota. A venda e o caixa ficam iguais.</p>
            )}
            {/* Venda já com NF: a tela não sabe com que valor a nota saiu, então não diz de onde ele vem (#1037). */}
            {!somenteLeitura && (
              <Nota>
                {guardados
                  ? 'Para mudar o valor, peça à administração.'
                  : `O valor e os pagamentos vêm da venda.${!tributacao.editavel ? ' Para mudar só na nota, peça à administração.' : ''}`}
              </Nota>
            )}
          </>
        )}
    </>
  )
}

const LinhaDePagamento = ({ forma, valor }: { forma: string; valor: number }) => (
  <span className="flex justify-between gap-3"><span>{forma}</span><span className="tabular-nums">{brl(valor)}</span></span>
)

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

const idDoAviso = (campo: CampoEditavel, i: number) => `tributacao-${campo}-aviso-${i}`

type AvisosPorCampo = ReturnType<typeof avisosDaTributacao>
type Opcao = { valor: string; nome: string; desabilitada?: boolean }

function AbaMoto({ resumo, chassi, tributacao, edicao, valores, somenteLeitura, ano, veiculo, recusa, avisos, subAba, onSubAba }: Props & {
  avisos: AvisosPorCampo; subAba: SubAbaId; onSubAba: (id: SubAbaId) => void
}) {
  const t = tributacao.padrao
  const { leitura } = edicao
  // Quem administra também edita na recusa (#847): o campo mostra o digitado, e o reenvio leva o que ele muda no padrão. Quem não edita
  // só lê o que a nota leva, o padrão com a edição por cima: para quem não edita, a edição é a da recusa em aberto, que o servidor reaplica
  // no reenvio (#846), também na conferência.
  const edita = tributacao.editavel && !somenteLeitura
  // O IBPT e a base do ICMS são do valor com que a nota sai (#1037).
  const valorDaNota = somenteLeitura ? resumo.valor : valores.leitura.valor
  const valorDoEnvio = (campo: CampoEditavel) => leitura.conferida[campo] ?? t[campo]
  const valorDe = (campo: CampoEditavel) => {
    const valor = valorDoEnvio(campo)
    return valor === '' && campo !== 'cstIpi' && !ehPercentual(campo) ? '—' : valorParaTela(campo, valor)
  }
  const marcaDoGrupo = (campos: readonly CampoEditavel[]): TipoDaMarca | null =>
    campos.some(c => leitura.erros[c]) ? 'erro' : campos.some(c => leitura.mudados.some(m => m.campo === c)) ? 'mudanca' : null
  // O código da regra que não está na lista continua escolhido (a nota o leva) e aparece primeiro, para a pessoa poder voltar a ele.
  // Sem código nenhum (regra sem CST de PIS ou COFINS), o select pede a escolha, em vez de mostrar um código que não existe.
  const opcoesDe = (campo: CampoEditavel): readonly Opcao[] | undefined => {
    if (campo === 'origem') return ORIGENS.map(([valor, nome]) => ({ valor, nome }))
    const codigos = PARES_DE_CODIGO.find(p => p.cst === campo)?.codigos(tributacao.regime)
    if (!codigos) return undefined
    const daRegra = t[campo]
    const foraDaLista: readonly Opcao[] = codigos.some(c => c.codigo === daRegra) ? []
      : [daRegra ? { valor: daRegra, nome: `${daRegra} (da regra)` } : { valor: '', nome: 'Escolha o código', desabilitada: true }]
    return [...foraDaLista, ...codigos.map(c => ({ valor: c.codigo, nome: valorParaTela(campo, c.codigo) }))]
  }
  // Sem nenhum dos dois percentuais do IBPT a nota sai sem o valor aproximado; com um só, o outro vale 0 (`tributosAproximados`).
  const semIbpt = CAMPOS_DO_IPI_IBPT.filter(c => c.startsWith('ibpt')).every(c => !valorDoEnvio(c))
  const emBranco = (campo: CampoEditavel) =>
    campo === 'cest' ? 'Em branco, a nota sai sem CEST.' : campo.startsWith('ibpt') && semIbpt ? 'Em branco, a nota sai sem o valor aproximado dos tributos.' : undefined
  const totalAproximado = tributosAproximados(valorDaNota, num(valorDoEnvio('ibptFederal')), num(valorDoEnvio('ibptEstadual')))?.valorTotal
  const levaAliquota = valorDoEnvio('aliquotaIcms') !== ''
  const aliquotaEscondida = leitura.aliquotasEscondidas.includes('aliquotaIcms')
  // Sem o campo (o código não a usa), quem edita ainda vê a alíquota que a nota leva: a da regra na interestadual de hoje, ou nenhuma.
  const aliquotaSoLida = edita && aliquotaEscondida
  return (
    <>
      <dl>
        <Linha rotulo="Produto">{resumo.produto.descricao}</Linha>
        {chassi && <Linha rotulo="Chassi">{chassi}</Linha>}
        {ano && <Linha rotulo="Ano fabricação/modelo">{ano.anoFabricacao}/{ano.anoModelo}</Linha>}
      </dl>
      <h3 className="flex items-center gap-2 pt-3 font-medium">Tributação{edita && recusa?.tributacao?.apontada && <SeloCorrigirAqui />}</h3>
      {edita && (tributacao.semRegra ? (
        <>
          <Nota>Vale só para esta nota. A ficha da moto não muda, e o CNPJ continua sem regra fiscal.</Nota>
          <Nota><span aria-hidden="true" className="font-semibold text-destructive">*</span> obrigatório para emitir</Nota>
        </>
      ) : <Nota>Vale só para esta nota. A regra e a ficha da moto não mudam.</Nota>)}
      <Tabs value={subAba} onValueChange={v => onSubAba(v as SubAbaId)} className="gap-0 pt-1">
        {/* overflow-y-hidden tira a barra vertical que o sublinhado da aba (5px abaixo) criava; o pb devolve esse espaço. */}
        <div className="overflow-x-auto overflow-y-hidden border-b border-border pb-[5px]">
          <TabsList variant="line" aria-label="Partes da tributação" activateOnFocus className="group-data-horizontal/tabs:h-11">
            {SUBABAS.map(s => {
              const faltam = leitura.aPreencher.filter(c => (s.campos as readonly CampoEditavel[]).includes(c)).length
              return (
                <TabsTrigger key={s.id} value={s.id} className="px-3">
                  {s.nome}
                  <Marca tipo={marcaDoGrupo(s.campos)} />
                  {faltam > 0 && <Badge variant="destructive" role="img" aria-label={`${faltam} a preencher`}>{faltam}</Badge>}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </div>
        {SUBABAS.map(s => (
          <TabsContent key={s.id} value={s.id} className="space-y-1 py-3">
            {edita ? (
              <div className="grid gap-x-3 gap-y-2 sm:grid-cols-2">
                {s.campos.filter(campo => !leitura.aliquotasEscondidas.includes(campo)).map(campo => (
                  <CampoDaTributacao
                    key={campo} campo={campo} tributacao={tributacao} edicao={edicao} opcoes={opcoesDe(campo)} emBranco={emBranco(campo)}
                    obrigatorio={tributacao.semRegra && (OBRIGATORIOS_SEM_REGRA as readonly CampoEditavel[]).includes(campo)}
                    descritoPor={(avisos[campo] ?? []).map((_, i) => idDoAviso(campo, i))}
                  />
                ))}
              </div>
            ) : (
              <dl>{s.campos.map(campo => <Linha key={campo} rotulo={ROTULO_DO_CAMPO[campo]}>{valorDe(campo)}</Linha>)}</dl>
            )}
            {s.campos.flatMap(campo => (avisos[campo] ?? []).map((texto, i) => (
              <p key={idDoAviso(campo, i)} id={idDoAviso(campo, i)} className="border-l-2 border-l-warning pl-3 text-sm">{texto}</p>
            )))}
            {s.id === 'outros' && totalAproximado != null && <dl><Linha rotulo="Tributos aproximados (IBPT)">{brl(totalAproximado)}</Linha></dl>}
            {s.id === 'icms' && (
              <>
                {(aliquotaSoLida || levaAliquota) && (
                  <dl>
                    {aliquotaSoLida && <Linha rotulo={ROTULO_DO_CAMPO.aliquotaIcms}>{valorDe('aliquotaIcms')}</Linha>}
                    {levaAliquota && <Linha rotulo="Base do ICMS">{brl(valorDaNota)}</Linha>}
                  </dl>
                )}
                {aliquotaSoLida && !levaAliquota && <Nota>Com este código a nota sai sem alíquota e sem base do ICMS.</Nota>}
              </>
            )}
          </TabsContent>
        ))}
      </Tabs>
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

/** Os campos cujo padrão vem da ficha da moto; os outros vêm da regra do CNPJ (a origem fiscal depende de a regra fixá-la). */
const CAMPOS_DA_FICHA: readonly CampoEditavel[] = ['ncm', 'cest']
const fonteDoPadrao = (campo: CampoEditavel, origemDaRegra: boolean) =>
  CAMPOS_DA_FICHA.includes(campo) || (campo === 'origem' && !origemDaRegra) ? 'Na ficha da moto' : 'Na regra'

/**
 * `descritoPor`: ids de outros elementos da aba que também descrevem o campo (o aviso mora fora da grade, no fim da sub-aba).
 * `opcoes`: o campo é uma lista (`<select>` nativo, como a origem da ficha). `emBranco`: o que a nota faz com o campo vazio, dito sob ele.
 * `obrigatorio`: marca o campo com asterisco e `aria-required`; a nota de um CNPJ sem regra fiscal o liga nos seis obrigatórios (#848), e o vazio pede "A preencher".
 * O código (CST) de ICMS, PIS, COFINS e IPI e a alíquota dele são dois campos deste mesmo componente, ligados por `PARES_DE_CODIGO`.
 */
function CampoDaTributacao({ campo, tributacao, edicao, descritoPor, opcoes, emBranco, obrigatorio }: {
  campo: CampoEditavel; tributacao: Tributacao; edicao: Props['edicao']; descritoPor: string[]; opcoes?: readonly Opcao[]; emBranco?: string; obrigatorio?: boolean
}) {
  const padrao = tributacao.padrao[campo]
  const digitado = edicao.digitado[campo]
  // O que a nota leva quando a pessoa não digitou: o da conferência (`lerRascunho`), que pode diferir do padrão, como o CST do IBS/CBS
  // que a troca da classificação esvaziou. Vale para todo campo, não só o CST. Vem da `conferida`, não do pedido: o pedido não leva o que o servidor deriva.
  const daNota = edicao.leitura.conferida[campo] ?? padrao
  // O percentual que veio do banco ("0.6500", "4.00") aparece como se digita ("0,65", "4"); o que a pessoa digitou fica como foi.
  const valor = digitado ?? (ehPercentual(campo) ? percentualParaDigitar(daNota) : daNota)
  const erro = edicao.leitura.erros[campo]
  const mudou = edicao.leitura.mudados.some(m => m.campo === campo)
  const id = `tributacao-${campo}`
  const rotulo = ROTULO_DO_CAMPO[campo]
  const descricao = [`${id}-dica`, ...descritoPor].join(' ')
  // Borda tracejada no obrigatório vazio: o asterisco e o "A preencher" não dependem só dela, que é só um reforço.
  const vazioObrigatorio = obrigatorio && !valor.trim() && !erro
  const raiz = useRef<HTMLDivElement>(null)
  const par = PARES_DE_CODIGO.find(p => p.cst === campo)
  // Escolher o código da regra é voltar a ele (a alíquota digitada para outro código volta junto, no `onVoltar`). Outro código leva a alíquota que
  // ele começa levando: o que cobra não herda o 0 de quem não cobrava.
  const escolherCodigo = (codigo: string) => {
    if (codigo === padrao) return edicao.onVoltar(campo)
    edicao.onMudar(campo, codigo)
    const aliquota = par && aliquotaAoTrocarCodigo(campo, codigo, edicao.digitado[par.aliquota] ?? tributacao.padrao[par.aliquota])
    if (par && aliquota !== undefined) edicao.onMudar(par.aliquota, aliquota)
  }
  // O "Voltar" some ao ser acionado: sem isto o foco cairia na página e quem usa o teclado perderia o lugar.
  const voltar = () => { edicao.onVoltar(campo); raiz.current?.querySelector<HTMLElement>('input, select')?.focus() }
  return (
    // O código na 1ª coluna e a alíquota dele na 2ª (e o IBPT federal abre a linha seguinte): com a alíquota escondida, o campo seguinte não sobe para o lado do código.
    <div ref={raiz} className={cn('space-y-1', campo === 'naturezaOperacao' && 'sm:col-span-2', (par || campo === 'ibptFederal') && 'sm:col-start-1', PARES_DE_CODIGO.some(p => p.aliquota === campo) && 'sm:col-start-2')}>
      <Label htmlFor={id} className={obrigatorio ? 'gap-0.5' : undefined}>{rotulo}{obrigatorio && <span aria-hidden="true" className="text-destructive">*</span>}</Label>
      {opcoes ? (
        // <select> nativo, como a origem da ficha: o Select do design system mostra o valor cru quando difere do texto.
        // Escolher o valor do padrão é voltar a ele.
        <select
          id={id} value={valor} aria-describedby={descricao} aria-required={obrigatorio || undefined}
          onChange={e => (par ? escolherCodigo(e.target.value) : e.target.value === padrao ? edicao.onVoltar(campo) : edicao.onMudar(campo, e.target.value))}
          className={cn('h-11 w-full rounded-lg border border-input bg-transparent px-2.5 text-base sm:text-sm dark:bg-input/30', vazioObrigatorio && 'border-dashed')}
        >
          {opcoes.map(o => <option key={o.valor} value={o.valor} disabled={o.desabilitada}>{o.nome}</option>)}
        </select>
      ) : (
        <Input
          id={id} value={valor} onChange={e => edicao.onMudar(campo, e.target.value)} className={cn('h-11', vazioObrigatorio && 'border-dashed')} autoComplete="off"
          inputMode={ehPercentual(campo) ? 'decimal' : campo === 'naturezaOperacao' ? undefined : 'numeric'}
          aria-invalid={erro ? true : undefined} aria-required={obrigatorio || undefined} aria-describedby={descricao}
        />
      )}
      <div className="flex min-h-5 items-center justify-between gap-2 text-xs">
        {/* O id fica num `span` só do texto: com o id no `div`, o leitor de tela leria o "Voltar" junto da descrição do campo. */}
        <span id={`${id}-dica`} className={erro ? 'text-destructive' : 'text-muted-foreground'}>
          {erro
            ? erro
            : campo === 'cstIbsCbs' && !valor.trim()
              ? 'Em branco, a Nota Gateway preenche pela classificação.'
              : mudou
                ? (obrigatorio ? 'Preenchido nesta nota' : `${fonteDoPadrao(campo, tributacao.origemDaRegra)}: ${valorParaTela(campo, padrao)}`)
                : !valor.trim() && (obrigatorio ? 'A preencher' : emBranco)}
        </span>
        {digitado !== undefined && (erro || mudou) && (
          <Button type="button" variant="ghost" className="min-h-11 shrink-0" onClick={voltar}>Voltar<span className="sr-only"> {rotulo}</span></Button>
        )}
      </div>
    </div>
  )
}

function AbaEntrega({ exigeEntrega, somenteLeitura, transporte, onTransporte, recusa, podeAdministrar }: Props) {
  if (!exigeEntrega) return <p className="text-muted-foreground">A nota sai sem frete.</p>
  if (somenteLeitura) return <p className="text-muted-foreground">Esta venda já tem NF: a entrega não muda aqui.</p>
  // O reenvio do vendedor não manda transporte (#535): sem formulário que pareça valer.
  if (recusa && !podeAdministrar) return <p className="text-muted-foreground">A entrega segue como foi enviada. Para mudar, peça à administração.</p>
  return <TransporteForm dados={transporte} onChange={onTransporte} />
}

function AbaDifal({ difal, somenteLeitura, pedeAdministracao, recusa }: Props & { difal: NonNullable<Props['difal']> }) {
  if (somenteLeitura || pedeAdministracao || recusa?.difalSomenteLeitura) {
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

function AbaObservacao({ observacao, somenteLeitura, pedeAdministracao, recusa }: Props) {
  const texto = observacao.editada ?? observacao.padrao
  // Na recusa a observação só se lê: o texto que vai. Editar é na conferência, para onde o "Reenviar" volta (P5).
  if (somenteLeitura || pedeAdministracao || recusa) {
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
