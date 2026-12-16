import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A linha do cartão de lista (celular): a do detalhe, compacta e sem divisória. É o `className` das linhas de `LinhaDeDetalhe` dentro do cartão. */
export const LINHA_DO_CARTAO = 'border-0 py-0 text-[13px]'

/** Rótulo à esquerda e valor à direita, com divisória: as linhas do detalhe (gaveta do celular, painel do desktop). `className` ajusta a linha onde ela entra sem divisória, como no cartão. */
export function LinhaDeDetalhe({ rotulo, children, className }: { rotulo: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex justify-between gap-3 border-b border-border py-2 last:border-0', className)}>
      <span className="text-muted-foreground">{rotulo}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  )
}
