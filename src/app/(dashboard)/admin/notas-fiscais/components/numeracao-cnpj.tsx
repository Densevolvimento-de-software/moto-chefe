'use client'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { dataPuraBr } from '@/lib/data-venda'
import type { ConfigNotaGateway } from '@/lib/notagateway/client'
import { FRASE_NAO_CONFIRMOU, FRASE_SERIE, validarNumeracaoPedida, type Numeracao, type NumeracaoNoPainel, type UltimaDoBling } from '@/lib/notagateway/numeracao'
import type { LinhaCnpj } from '@/lib/notagateway/notas-fiscais-tela'
import type { SituacaoNaNg } from '@/lib/notagateway/situacao-na-ng'
import { gravarNumeracaoAction } from '../actions'
import { NOME_DO_AMBIENTE } from './resumo-cnpj'

type Ambiente = ConfigNotaGateway['ambiente']
const AMBIENTES: readonly Ambiente[] = ['Producao', 'Homologacao']

const linhaDoBling = (u: UltimaDoBling) =>
  `Última nota do Bling guardada no MOVA, série ${u.serie}: nº ${u.numero}${u.data ? `, de ${dataPuraBr(u.data)}` : ''}. Pode haver outra depois.`

/**
 * Numeração da NF-e do CNPJ aberto no painel, só para o admin_geral: o que a Nota Gateway tem em cada ambiente, ao lado do que o MOVA já usou.
 * Os números são os da leitura do servidor; sem ela, não há campo nenhum, porque sem o que a NG tem não há o que conferir na gravação.
 */
export function NumeracaoCnpj({ grupoId, c, situacao, aoMudarAtual }: {
  grupoId: string
  c: LinhaCnpj
  situacao: SituacaoNaNg | null
  /** O que a NG tem agora num ambiente, segundo a resposta de uma gravação. */
  aoMudarAtual: (ambiente: Ambiente, atual: Numeracao | null) => void
}) {
  const numeracao = situacao?.ok ? situacao.numeracao : null
  return (
    <div className="space-y-3 border-t pt-4">
      <h4 className="font-medium text-foreground text-sm">Numeração da NF-e</h4>
      <p className="text-xs text-muted-foreground">Só o Admin Geral altera a numeração. O número fica na Nota Gateway: o MOVA lê ao abrir esta tela e grava lá.</p>
      {!c.ng ? <p className="text-sm">Cadastre a empresa na Nota Gateway acima para ler e gravar a numeração.</p>
        : !situacao ? <p className="text-sm">Lendo a numeração na Nota Gateway...</p>
        : !numeracao ? <p className="text-sm text-warning">Sem a leitura da Nota Gateway, não dá para mostrar nem gravar a numeração. Feche e abra o painel para tentar de novo.</p>
        : AMBIENTES.map(a => <CartaoDeNumeracao key={a} grupoId={grupoId} cnpjGrupoId={c.cnpjGrupoId} ambiente={a} dados={numeracao[a]} aoMudarAtual={aoMudarAtual} />)}
    </div>
  )
}

/** Mensagem do cartão: o sucesso fala na região de status, a recusa no alerta. `campo` é o que o limite apontou. */
type Mensagem = { tipo: 'sucesso' | 'erro'; texto: string; campo?: 'serie' | 'proximo' }
type AlvoDoFoco = 'salvar' | 'serie' | 'proximo'

function CartaoDeNumeracao({ grupoId, cnpjGrupoId, ambiente, dados, aoMudarAtual }: {
  grupoId: string; cnpjGrupoId: string; ambiente: Ambiente; dados: NumeracaoNoPainel
  aoMudarAtual: (ambiente: Ambiente, atual: Numeracao | null) => void
}) {
  const id = useId()
  const nome = NOME_DO_AMBIENTE[ambiente]
  const { atual } = dados
  const [serie, setSerie] = useState(atual?.serie ?? dados.sugestao?.serie ?? '')
  const [proximo, setProximo] = useState(atual ? '' : String(dados.sugestao?.proximoNumero ?? ''))
  const [mensagem, setMensagem] = useState<Mensagem | null>(null)
  // useState e não useTransition, pelo motivo de `envio-a1.tsx`. A ref fecha o intervalo entre o clique e o desenho do botão travado.
  const [gravando, setGravando] = useState(false)
  const emVoo = useRef(false)
  const [foco, pedirFoco] = useState<{ alvo: AlvoDoFoco } | null>(null)
  const salvarRef = useRef<HTMLButtonElement>(null)
  const serieRef = useRef<HTMLInputElement>(null)
  const proximoRef = useRef<HTMLInputElement>(null)
  // O foco só vai depois do desenho: com o botão ainda travado, `focus()` não faz nada.
  useEffect(() => {
    if (foco) ({ salvar: salvarRef, serie: serieRef, proximo: proximoRef })[foco.alvo].current?.focus()
  }, [foco])

  function mexer(atualizar: () => void) {
    atualizar()
    setMensagem(null)
  }

  async function gravar(e: FormEvent) {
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
    emVoo.current = true
    setGravando(true)
    let r: Awaited<ReturnType<typeof gravarNumeracaoAction>>
    try {
      r = await gravarNumeracaoAction({ grupoId, cnpjGrupoId, ambiente, ...pedida.numeracao, esperado: atual })
    } catch {
      // A resposta pode ter caído depois de o POST sair: não se diz que nada foi gravado.
      r = { ok: false, erro: FRASE_NAO_CONFIRMOU }
    }
    emVoo.current = false
    setGravando(false)
    if (r.ok) {
      aoMudarAtual(ambiente, r.numeracao)
      setSerie(r.numeracao.serie)
      setProximo('')
      setMensagem({ tipo: 'sucesso', texto: `Gravada na Nota Gateway: série ${r.numeracao.serie}, próximo número ${r.numeracao.proximoNumero}.` })
      pedirFoco({ alvo: 'salvar' })
    } else if ('erro' in r) {
      if (r.atual !== undefined) aoMudarAtual(ambiente, r.atual)
      setMensagem({ tipo: 'erro', texto: r.erro })
      pedirFoco({ alvo: 'salvar' })
    }
  }

  const apontado = (campo: 'serie' | 'proximo') => mensagem?.campo === campo
  return (
    <form role="group" aria-labelledby={`${id}-nome`} onSubmit={gravar} className="space-y-3 rounded-lg border bg-muted/60 p-3">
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
      <p role="status" className="text-sm empty:hidden">{gravando ? 'Gravando...' : mensagem?.tipo === 'sucesso' ? mensagem.texto : ''}</p>
      <Button ref={salvarRef} type="submit" size="sm" wrap disabled={gravando} className={AREA_DE_TOQUE_NO_CELULAR}>{`Salvar numeração de ${nome.toLowerCase()}`}</Button>
    </form>
  )
}
