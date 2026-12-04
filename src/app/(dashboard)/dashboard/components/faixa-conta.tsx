import type { ItemFaixa } from '@/lib/dashboard-painel'
import { cn } from '@/lib/utils'

// Faixa fina com a conta de um número: uma coluna por item (no celular, grade de 2). Cores só por variável do tema.
export function FaixaConta({ itens, nota }: { itens: ItemFaixa[]; nota?: string | null }) {
  return (
    <div>
      <dl
        className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-border bg-card px-4 py-3 sm:gap-x-0 sm:divide-x sm:divide-border sm:[grid-template-columns:var(--colunas)]"
        style={{ '--colunas': `repeat(${itens.length}, minmax(0, 1fr))` } as React.CSSProperties}
      >
        {itens.map(item => (
          <div key={item.rotulo} className="min-w-0 sm:px-4 sm:first:pl-0 sm:last:pr-0">
            <dt className="text-xs text-muted-foreground">{item.rotulo}</dt>
            <dd className={cn('text-sm font-semibold tabular-nums', item.destaque ? 'text-primary-text' : 'text-foreground')}>{item.valor}</dd>
            {item.estimada && <p className="text-xs text-warning">estimada</p>}
          </div>
        ))}
      </dl>
      {nota && <p className="mt-2 text-xs text-muted-foreground">{nota}</p>}
    </div>
  )
}
