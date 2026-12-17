'use client'

import { cn } from '@/lib/utils'

// Grupo de rádio com duas opções, como o seletor do padrão do simulador. `valor` null = ainda sem resposta: nenhuma opção marcada.
// Abaixo de lg a tela é de toque (cartões), e o botão chega a 44 px.
export function SimNao({ rotulo, valor, onChange, disabled = false }: { rotulo: string; valor: boolean | null; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={rotulo} className="inline-flex gap-0.5 rounded-lg border p-0.5">
      {[true, false].map(opcao => (
        <button
          key={String(opcao)}
          type="button"
          role="radio"
          aria-checked={valor === opcao}
          disabled={disabled}
          onClick={() => onChange(opcao)}
          className={cn(
            'h-7 min-w-13 rounded-md px-2.5 text-sm font-medium transition-colors max-lg:h-11 disabled:opacity-60',
            valor === opcao ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {opcao ? 'Sim' : 'Não'}
        </button>
      ))}
    </div>
  )
}
