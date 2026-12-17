'use client'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { dataPuraBr } from '@/lib/data-venda'
import { formatarCpfCnpj } from '@/lib/documento'
import { NOME_DO_AMBIENTE } from '@/lib/notagateway/ambiente'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import type { PedidoDeGravacao, ResultadoNumeracao } from '@/lib/notagateway/gravar-numeracao'
import { confirmouTudo, FRASE_NAO_CONFIRMOU, FRASE_SERIE, validarNumeracaoPedida, type Numeracao, type NumeracaoNoPainel, type UltimaDoBling } from '@/lib/notagateway/numeracao'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import { gravarNumeracaoAction } from '../actions'

type Ambiente = ConfigNotaGateway['ambiente']
const AMBIENTES: readonly Ambiente[] = ['Producao', 'Homologacao']

const linhaDoBling = (u: UltimaDoBling) =>
  `Última nota do Bling guardada no MOVA, série ${u.serie}: nº ${u.numero}${u.data ? `, de ${dataPuraBr(u.data)}` : ''}. Pode haver outra depois.`

/**
 * Numeração da NF-e do CNPJ aberto no painel, só para o admin_geral: o que a Nota Gateway tem em cada ambiente, ao lado do que o MOVA já usou.
 * Os números são os da leitura do servidor; sem ela, não há campo nenhum, porque sem o que a NG tem não há o que conferir na gravação.
 */
export function NumeracaoCnpj({ grupoId, c, situacao, aoMudarAtual, aoReler }: {
  grupoId: string
  c: LinhaCnpj
  situacao: SituacaoNaNg | null
  /** O que a NG tem agora num ambiente, segundo a resposta de uma gravação. */
  aoMudarAtual: (ambiente: Ambiente, atual: Numeracao | null) => void
  /** A resposta de uma gravação trouxe a numeração nova da NG, por sucesso ou por recusa: o painel relê a NG. */
  aoReler: () => void
}) {
  const numeracao = situacao?.ok ? situacao.numeracao : null
  return (
    <div className="space-y-3 border-t pt-4">
      <h4 className="font-medium text-foreground text-sm">Numeração da NF-e</h4>
      <p className="text-xs text-muted-foreground">Só o Admin Geral altera a numeração. O número fica na Nota Gateway: o MOVA lê ao abrir esta tela e grava lá.</p>
      {!c.ng ? <p className="text-sm">Cadastre a empresa na Nota Gateway acima para ler e gravar a numeração.</p>
        : !situacao ? <p className="text-sm">Lendo a numeração na Nota Gateway...</p>
        : !numeracao ? <p className="text-sm text-warning">Sem a leitura da Nota Gateway, não dá para mostrar nem gravar a numeração. Feche e abra o painel para tentar de novo.</p>
        : AMBIENTES.map(a => <CartaoDeNumeracao key={a} grupoId={grupoId} c={c} ambiente={a} dados={numeracao[a]} aoMudarAtual={aoMudarAtual} aoReler={aoReler} />)}
    </div>
  )
}

/** Com o painel já fechado, o resultado da gravação sai no canto da tela, com o CNPJ e o ambiente enviados. */
function avisarNoCanto(r: ResultadoNumeracao, ambiente: Ambiente, cnpj: string) {
  const de = `${NOME_DO_AMBIENTE[ambiente].toLowerCase()} do CNPJ ${formatarCpfCnpj(cnpj)}`
  if (r.ok) toast.success(`Numeração de ${de} gravada: série ${r.numeracao.serie}, próximo número ${r.numeracao.proximoNumero}.`)
  else if ('erro' in r) toast.error(`Numeração de ${de}: ${r.erro}`)
  else toast.warning(`A numeração de ${de} não foi gravada: faltou confirmar. Abra o painel e grave de novo.`)
}

/** Mensagem do cartão: o sucesso fala na região de status, a recusa no alerta. `campo` é o que o limite apontou. */
type Mensagem = { tipo: 'sucesso' | 'erro'; texto: string; campo?: 'serie' | 'proximo' }
type AlvoDoFoco = 'salvar' | 'serie' | 'proximo' | 'caixa'
const TITULO_DA_CAIXA = 'Confirmar antes de gravar'
/**
 * A resposta pode levar até 45 s e o resto da tela segue editável: quem foi digitar no outro cartão, na regra ou na credencial, ou está na caixa de confirmação do outro cartão, não perde o foco quando ela chega.
 * Corpo da página e o próprio painel (que recebe o foco quando o botão trava) contêm o cartão, e o próprio cartão e o que há nele: com esses o foco segue como sempre.
 */
function focoEstaForaDoCartao(cartao: HTMLElement | null) {
  const foco = document.activeElement
  return !!cartao && !!foco && !cartao.contains(foco) && !foco.contains(cartao)
}
/** O pedido que o servidor quer ver confirmado e as frases dele, como vieram; `mudou` é a segunda leitura das frases que não bate com a primeira. */
type Confirmacao = { pedido: PedidoDeGravacao; frases: string[]; mudou: boolean }

function CartaoDeNumeracao({ grupoId, c, ambiente, dados, aoMudarAtual, aoReler }: {
  grupoId: string; c: LinhaCnpj; ambiente: Ambiente; dados: NumeracaoNoPainel
  aoMudarAtual: (ambiente: Ambiente, atual: Numeracao | null) => void
  aoReler: () => void
}) {
  const id = useId()
  const nome = NOME_DO_AMBIENTE[ambiente]
  const { atual } = dados
  const [serie, setSerie] = useState(atual?.serie ?? dados.sugestao?.serie ?? '')
  const [proximo, setProximo] = useState(atual ? '' : String(dados.sugestao?.proximoNumero ?? ''))
  const [mensagem, setMensagem] = useState<Mensagem | null>(null)
  // useState e não useTransition, pelo motivo de `envio-a1.tsx`. A ref fecha o intervalo entre o clique e o desenho do botão travado.
  const [gravando, setGravando] = useState(false)
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null)
  const emVoo = useRef(false)
  // O painel pode fechar, ou a empresa mudar, com a gravação em curso: ela segue no servidor, e quem responde ao usuário passa a ser o aviso do canto.
  const montado = useRef(true)
  useEffect(() => {
    montado.current = true
    return () => { montado.current = false }
  }, [])
  const [foco, pedirFoco] = useState<{ alvo: AlvoDoFoco } | null>(null)
  const salvarRef = useRef<HTMLButtonElement>(null)
  const serieRef = useRef<HTMLInputElement>(null)
  const proximoRef = useRef<HTMLInputElement>(null)
  const caixaRef = useRef<HTMLDivElement>(null)
  const cartaoRef = useRef<HTMLFormElement>(null)
  // O foco só vai depois do desenho: com o botão ainda travado, `focus()` não faz nada.
  useEffect(() => {
    if (foco) ({ salvar: salvarRef, serie: serieRef, proximo: proximoRef, caixa: caixaRef })[foco.alvo].current?.focus()
  }, [foco])

  function mexer(atualizar: () => void) {
    atualizar()
    setMensagem(null)
    setConfirmacao(null)
  }

  /** O foco que o resultado do servidor pede; só o clique da pessoa dentro do cartão (limites, "Voltar") o move sem esta conferência. */
  function pedirFocoDaResposta(alvo: AlvoDoFoco) {
    if (!focoEstaForaDoCartao(cartaoRef.current)) pedirFoco({ alvo })
  }

  function voltar() {
    setConfirmacao(null)
    pedirFoco({ alvo: 'salvar' })
  }

  function salvar(e: FormEvent) {
    e.preventDefault()
    if (emVoo.current) return
    // Só dígitos viram número: `Number('1e3')` daria 1000 e "1.300" não é número para o servidor.
    const limpo = proximo.trim()
    const pedida = validarNumeracaoPedida(serie, /^\d+$/.test(limpo) ? Number(limpo) : NaN)
    if (!pedida.ok) {
      const campo = pedida.erro === FRASE_SERIE ? 'serie' : 'proximo'
      setMensagem({ tipo: 'erro', texto: pedida.erro, campo })
      pedirFoco({ alvo: campo })
      return
    }
    void enviar({ grupoId, cnpjGrupoId: c.cnpjGrupoId, ambiente, ...pedida.numeracao, esperado: atual })
  }

  async function enviar(pedido: PedidoDeGravacao) {
    if (emVoo.current) return
    emVoo.current = true
    setGravando(true)
    // A recusa anterior sai já no envio: se a mesma frase voltar, o alerta nasce de novo; sem mudança na tela, o leitor de tela não teria o que anunciar.
    setMensagem(null)
    let r: Awaited<ReturnType<typeof gravarNumeracaoAction>>
    try {
      r = await gravarNumeracaoAction(pedido)
    } catch {
      // A resposta pode ter caído depois de o POST sair: não se diz que nada foi gravado.
      r = { ok: false, erro: FRASE_NAO_CONFIRMOU }
    }
    emVoo.current = false
    if (!montado.current) { avisarNoCanto(r, ambiente, c.cnpj); return }
    setGravando(false)
    // Qualquer resposta que não seja pedir confirmação encerra a que estava aberta.
    setConfirmacao(antes => 'confirmar' in r ? { pedido, frases: r.confirmar, mudou: !!antes && !confirmouTudo(antes.frases, r.confirmar) } : null)
    if (r.ok) {
      aoMudarAtual(ambiente, r.numeracao)
      aoReler()
      setSerie(r.numeracao.serie)
      setProximo('')
      setMensagem({ tipo: 'sucesso', texto: `Gravada na Nota Gateway: série ${r.numeracao.serie}, próximo número ${r.numeracao.proximoNumero}.` })
      pedirFocoDaResposta('salvar')
    } else if ('erro' in r) {
      // A última do MOVA lida era da numeração antiga da NG: com a recusa trazendo a nova, ela só vale depois de outra leitura.
      if (r.atual !== undefined) { aoMudarAtual(ambiente, r.atual); aoReler() }
      setMensagem({ tipo: 'erro', texto: r.erro })
      pedirFocoDaResposta('salvar')
    } else {
      setMensagem(null)
      pedirFocoDaResposta('caixa')
    }
  }

  const apontado = (campo: 'serie' | 'proximo') => mensagem?.campo === campo
  return (
    <form ref={cartaoRef} aria-labelledby={`${id}-nome`} onSubmit={salvar} className="space-y-3 rounded-lg border bg-muted/60 p-3">
      <p id={`${id}-nome`} className="text-xs font-medium text-muted-foreground">{nome}</p>
      <div className="space-y-1 text-sm">
        <p>
          Na Nota Gateway:{' '}
          {atual ? `série ${atual.serie}, próximo número ${atual.proximoNumero}` : <Badge variant="outline" className="text-warning border-warning/50">não configurada</Badge>}
        </p>
        {atual && <p className="text-xs text-muted-foreground">{`Último número usado pelo MOVA na série ${atual.serie}: ${dados.ultimaDoMova ?? 'sem informação'}`}</p>}
        {ambiente === 'Producao' && (dados.ultimasDoBling.length
          ? dados.ultimasDoBling.map(u => <p key={u.serie} className="text-xs text-muted-foreground">{linhaDoBling(u)}</p>)
          : <p className="text-xs text-muted-foreground">Última nota do Bling guardada no MOVA: sem informação</p>)}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-serie`} className="text-xs">Série</Label>
        <Input
          ref={serieRef} id={`${id}-serie`} inputMode="numeric" autoComplete="off" value={serie} disabled={gravando} onChange={e => mexer(() => setSerie(e.target.value))}
          aria-invalid={apontado('serie') || undefined} aria-describedby={apontado('serie') ? `${id}-erro` : undefined} className="h-10 font-mono"
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-proximo`} className="text-xs">Próximo número</Label>
        <Input
          ref={proximoRef} id={`${id}-proximo`} inputMode="numeric" autoComplete="off" value={proximo} disabled={gravando} onChange={e => mexer(() => setProximo(e.target.value))}
          aria-invalid={apontado('proximo') || undefined} aria-describedby={apontado('proximo') ? `${id}-erro` : undefined} className="h-10 font-mono"
        />
      </div>
      {mensagem?.tipo === 'erro' && <p id={`${id}-erro`} role="alert" className="text-sm text-destructive">{mensagem.texto}</p>}
      {confirmacao && (
        <div
          ref={caixaRef} role="group" aria-labelledby={`${id}-confirmar`} aria-describedby={`${id}-frases`} tabIndex={-1}
          className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <p id={`${id}-confirmar`} className="font-semibold">{TITULO_DA_CAIXA}</p>
          {/* O leitor de tela lê o título ao entrar na caixa e estas frases como a descrição dela: sem isso, "Gravar na Nota Gateway" viria antes de ouvi-las. */}
          <div id={`${id}-frases`} className="space-y-2">
            {confirmacao.mudou && <p>Os números mudaram desde a última conferência. Leia de novo antes de gravar.</p>}
            {/* A linha do Bling é só para conferir: o servidor não a conhece, e `confirmado` leva só as frases dele. */}
            {ambiente === 'Producao' && dados.ultimasDoBling.filter(u => u.serie === confirmacao.pedido.serie).map(u => <p key={u.serie}>{linhaDoBling(u)}</p>)}
            {confirmacao.frases.map(f => <p key={f}>{f}</p>)}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="sm" wrap disabled={gravando} onClick={voltar} className={AREA_DE_TOQUE_NO_CELULAR}>Voltar</Button>
            <Button type="button" size="sm" wrap disabled={gravando} onClick={() => void enviar({ ...confirmacao.pedido, confirmado: confirmacao.frases })} className={AREA_DE_TOQUE_NO_CELULAR}>Gravar na Nota Gateway</Button>
          </div>
        </div>
      )}
      {/* Vazia, a região fica fora da vista mas na árvore de acessibilidade: com `hidden` ela só nasceria junto do texto, e o leitor de tela não o anunciaria.
          Com a caixa aberta e sem envio ela repete o título da caixa só para o leitor de tela: quem está com o foco em outro lugar fica sabendo que falta confirmar. */}
      <p role="status" className={`text-sm ${confirmacao && !gravando ? 'sr-only' : 'empty:sr-only'}`}>
        {gravando ? 'Gravando...' : mensagem?.tipo === 'sucesso' ? mensagem.texto : confirmacao ? TITULO_DA_CAIXA : ''}
      </p>
      <Button ref={salvarRef} type="submit" size="sm" wrap disabled={gravando} className={AREA_DE_TOQUE_NO_CELULAR}>{`Salvar numeração de ${nome.toLowerCase()}`}</Button>
    </form>
  )
}
