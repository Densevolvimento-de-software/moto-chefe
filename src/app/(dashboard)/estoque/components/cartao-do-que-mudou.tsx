'use client'
import { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

export const contagemDeCampos = (n: number) => (n === 1 ? '1 campo' : `${n} campos`)

/**
 * A moldura do cartão "O que mudou". No celular ele fica recolhido numa linha e abre com um toque, para não tomar o lugar do campo em edição
 * (#1037, #1055); quem monta controla o aberto, porque tocar num campo o recolhe. `desfazer` é o botão que volta o cartão inteiro: no desktop
 * vai ao lado do título, no celular ao fim das linhas.
 */
export function CartaoDoQueMudou({ total, aberto, onAbrir, desfazer, cartaoRef, children }: {
  total: number
  aberto: boolean
  onAbrir: (aberto: boolean) => void
  desfazer?: React.ReactNode
  cartaoRef?: React.Ref<HTMLDivElement>
  children: React.ReactNode
}) {
  const id = useId()
  const titulo = 'O que mudou nesta nota'
  const selo = <span className="rounded-full bg-warning/10 px-2 text-xs font-medium whitespace-nowrap text-warning">{contagemDeCampos(total)}</span>
  return (
    <div ref={cartaoRef} role="group" aria-label={titulo} className="rounded-lg border border-warning/45 bg-warning/5 p-3 max-sm:py-0">
      <div className="flex items-center justify-between gap-2 max-sm:hidden">
        <span className="flex min-w-0 items-center gap-2"><span className="font-medium">{titulo}</span>{selo}</span>
        {desfazer}
      </div>
      <button type="button" aria-expanded={aberto} aria-controls={id} onClick={() => onAbrir(!aberto)} className="flex min-h-11 w-full items-center justify-between gap-2 text-left font-medium sm:hidden">
        <span>{titulo}</span>
        <span className="flex items-center gap-2">{selo}<ChevronDown aria-hidden="true" className={cn('size-4 transition-transform motion-reduce:transition-none', aberto && 'rotate-180')} /></span>
      </button>
      <div id={id} className={cn('max-sm:pb-2.5', !aberto && 'max-sm:hidden')}>
        {children}
        {desfazer && <div className="flex justify-end sm:hidden">{desfazer}</div>}
      </div>
    </div>
  )
}
