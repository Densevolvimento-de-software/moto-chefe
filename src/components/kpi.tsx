const TOM_KPI = {
  aviso:  'bg-warning/10 text-warning',
  perigo: 'bg-destructive/10 text-destructive',
  ok:     'bg-primary-soft text-primary-text',
  neutro: 'border border-border bg-card text-foreground',
}

const LARGURA_FAIXA = 'min-w-40 shrink-0 snap-start lg:min-w-0'

/**
 * Card de número do topo das listas (Vendas, Peças, OS, Pendências). Por padrão, no celular os cards formam uma faixa que
 * rola para o lado (o pai usa flex + overflow-x); do desktop para cima, grade. `faixa={false}` deixa o pai
 * montar uma grade que cabe na largura (três cards lado a lado no celular).
 */
export function Kpi({ tom, titulo, valor, nota, faixa = true }: {
  tom: keyof typeof TOM_KPI; titulo: string; valor: React.ReactNode; nota?: string; faixa?: boolean
}) {
  return (
    <div className={`${faixa ? LARGURA_FAIXA : ''} rounded-lg px-4 py-3 ${TOM_KPI[tom]}`}>
      <p className="text-xs font-medium tracking-wide uppercase">{titulo}</p>
      <p className="mt-0.5 text-2xl font-bold">{valor}</p>
      {nota && <p className="mt-0.5 text-xs">{nota}</p>}
    </div>
  )
}
