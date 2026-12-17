'use client'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

// Dois botões num grupo rotulado, cada um com `aria-pressed`, como o protótipo. Não é radiogroup: esse papel promete setas e uma parada só de Tab,
// e aqui cada botão é uma parada de Tab, com Espaço e Enter do próprio botão. O `Button` dá o anel de foco. `valor` null = ainda sem resposta:
// nenhuma opção pressionada. Abaixo de lg a tela é de toque (cartões), e o botão chega a 44 px.
export function SimNao({ rotulo, valor, onChange, disabled = false }: { rotulo: string; valor: boolean | null; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label={rotulo} className="inline-flex gap-0.5 rounded-lg border p-0.5">
      {[true, false].map(opcao => (
        <Button
          key={String(opcao)}
          type="button"
          variant={valor === opcao ? 'default' : 'ghost'}
          aria-pressed={valor === opcao}
          disabled={disabled}
          onClick={() => onChange(opcao)}
          className={cn('h-7 min-w-13 rounded-md max-lg:h-11 disabled:opacity-60', valor !== opcao && 'text-muted-foreground')}
        >
          {opcao ? 'Sim' : 'Não'}
        </Button>
      ))}
    </div>
  )
}
