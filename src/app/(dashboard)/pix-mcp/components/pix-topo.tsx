'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ResumoFaixa, type ItemResumo } from '@/components/resumo-faixa'
import { PeriodoAtalhos } from '@/components/periodo-atalhos'
import { BotaoAtualizar } from '@/components/botao-atualizar'
import { useAcaoDemorada } from '@/hooks/use-acao-demorada'
import type { ResultadoSyncPix } from '@/lib/pix-sync'

type Props = {
  itens: ItemResumo[]
  from: string
  to: string
  hoje: string
  min: string
  rotuloSync: string
  sincronizarAoAbrir: boolean
  /** Conta nova ou que não veio mais (calculado no servidor, do que está guardado): aparece ao abrir, antes de qualquer sincronização. */
  avisosDeContas: string[]
}

// A sincronização com o mcp.ai leva de segundos a mais de 1 min, então roda aqui, depois de a
// tabela já ter aparecido com o que está no banco (#126). O mesmo estado alimenta o botão do
// celular (sobre o fio do resumo) e a linha do tablet para cima (ao lado do período).
export function PixTopo({ itens, from, to, hoje, min, rotuloSync, sincronizarAoAbrir, avisosDeContas }: Props) {
  const router = useRouter()
  const { pendente, disparar } = useAcaoDemorada<ResultadoSyncPix>('/api/pix-mcp/sincronizar')
  // falha = nada sincronizou; parcial = alguma conta não foi lida (aviso com a conta, visível também no celular).
  const [aviso, setAviso] = useState<{ tipo: 'falha' | 'parcial'; detalhe: string } | null>(null)
  const disparou = useRef(false)

  async function sincronizar(forcar: boolean) {
    setAviso(null)
    const r = await disparar({ forcar })
    if (!r.ok) setAviso({ tipo: 'falha', detalhe: r.erro })
    else if (!r.dados.ok) setAviso({ tipo: 'falha', detalhe: r.dados.erro })
    else if (r.dados.contasPuladas.length > 0) setAviso({ tipo: 'parcial', detalhe: r.dados.contasPuladas.join(', ') })
    router.refresh()
  }

  useEffect(() => {
    if (sincronizarAoAbrir && !disparou.current) {
      disparou.current = true
      sincronizar(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const botaoMobile = <BotaoAtualizar onClick={() => sincronizar(true)} pendente={pendente} />

  const linha = (
    <p className="flex items-center gap-3 text-xs text-muted-foreground">
      {pendente ? 'Sincronizando com o banco… pode levar cerca de 1 min' : rotuloSync}
      <button
        type="button"
        onClick={() => sincronizar(true)}
        disabled={pendente}
        className="inline-flex h-8 items-center gap-1.5 underline hover:text-foreground disabled:opacity-50 disabled:no-underline"
      >
        <RefreshCw className={cn('size-3.5', pendente && 'animate-spin')} /> Atualizar agora
      </button>
    </p>
  )

  return (
    <div className="space-y-4">
      <ResumoFaixa itens={itens} acaoMobile={botaoMobile} />
      <PeriodoAtalhos from={from} to={to} hoje={hoje} min={min} direita={linha} />
      {(avisosDeContas.length > 0 || aviso) && (
        // Um bloco só: as contas novas e as que não vieram mais, e por último o "Conta não lida" da sincronização (textos e estados distintos, R10).
        <div className="space-y-2">
          {avisosDeContas.map((texto, i) => <p key={`${i}:${texto}`} className="text-xs text-muted-foreground">{texto}</p>)}
          {aviso && (
            <p className="text-xs text-muted-foreground" title={aviso.tipo === 'falha' ? aviso.detalhe : undefined}>
              {aviso.tipo === 'falha'
                ? 'Não foi possível sincronizar agora. Mostrando os dados já salvos.'
                : `Conta não lida: ${aviso.detalhe}. Os dados dela podem estar desatualizados.`}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
