import type { ReactNode } from 'react'
import { BookOpen, ChevronDown } from 'lucide-react'

/** O bloco que abre e fecha com as notas do método ("Observações metodológicas", "Como o simulador calcula"). Cada filho é um `<li>`. */
export function NotasDobraveis({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
        <BookOpen className="size-4" aria-hidden />
        {titulo}
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">{children}</ul>
    </details>
  )
}
