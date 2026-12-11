import type { LucideIcon } from 'lucide-react'
import { FileDown } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * DANFE e XML de uma NF autorizada. Cada tela põe o rótulo e o ícone do DANFE e o ajuste de tamanho:
 * a devolução e a NF de venda não mostram o mesmo texto nem a mesma altura no desktop.
 */
export function LinksDaNf({ linkDanfe, linkXml, rotuloDanfe, IconeDanfe, classeExtra = '' }: {
  linkDanfe: string | null; linkXml: string | null; rotuloDanfe: string; IconeDanfe: LucideIcon; classeExtra?: string
}) {
  return (
    <>
      {linkDanfe && (
        <a href={linkDanfe} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ wrap: true }), 'min-h-11 w-full gap-2', classeExtra)}>
          <IconeDanfe className="size-4" /> {rotuloDanfe}
        </a>
      )}
      {linkXml && (
        <a href={linkXml} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline', wrap: true }), 'min-h-11 w-full gap-2', classeExtra)}>
          <FileDown className="size-4" /> Baixar XML
        </a>
      )}
    </>
  )
}
