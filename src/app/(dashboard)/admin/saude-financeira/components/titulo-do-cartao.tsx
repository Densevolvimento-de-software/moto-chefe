import type { ComponentType, ReactNode } from 'react'

/** Título de um cartão da Saúde financeira: ícone (só enfeite) e texto, com um `lado` opcional à direita. */
export function TituloDoCartao({ icone: Icone, destaque, children, lado }: {
  icone: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  destaque?: boolean
  children: ReactNode
  lado?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-6">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Icone className={destaque ? 'size-5 text-primary-text' : 'size-5 text-muted-foreground'} aria-hidden />
        {children}
      </h2>
      {lado}
    </div>
  )
}
