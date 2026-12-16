'use client'
import { Lock } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/**
 * Valor só de leitura, com cadeado, rótulo e ajuda: o CNPJ que já está cadastrado e não muda (#632). Fica aqui para o Editar Grupo e o
 * Nova Loja usarem o mesmo bloco. `id` é o do bloco; o rótulo ganha `<id>-rotulo` e o nomeia para o leitor de tela.
 */
export function CampoTravado({ id, rotulo, texto, ajuda, className }: { id: string; rotulo: string; texto: string; ajuda: string; className?: string }) {
  return (
    <div className="space-y-1.5">
      <Label id={`${id}-rotulo`} className="text-xs">{rotulo}</Label>
      <div id={id} role="group" aria-labelledby={`${id}-rotulo`} className={cn('flex min-h-9 items-center gap-2 rounded-lg border bg-muted px-2.5 py-1.5 text-sm text-muted-foreground', className)}>
        <Lock size={14} className="shrink-0" aria-hidden />{texto}
      </div>
      <p className="text-[11px] text-muted-foreground">{ajuda}</p>
    </div>
  )
}
