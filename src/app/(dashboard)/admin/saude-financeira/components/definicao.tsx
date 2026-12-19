'use client'

import type { ReactNode } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CircleHelp } from 'lucide-react'

/**
 * O "?" que abre a definição de um número. É um popover (abre por toque, clique ou Enter/Espaço; Esc e clique fora fecham), não um
 * tooltip: o tooltip do ui abre só por hover e foco, e no celular não há como abrir. A área de toque é de 44px (o ícone fica em 20).
 */
export function Definicao({ nome, children }: { nome: string; children: ReactNode }) {
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Definição de ${nome}`}
        className="relative inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none after:absolute after:-inset-3 after:content-[''] hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <CircleHelp className="size-4" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={8} collisionPadding={12} className="isolate z-50">
          <Popover.Popup aria-label={`Definição de ${nome}`} className="max-w-72 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md outline-none">
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
