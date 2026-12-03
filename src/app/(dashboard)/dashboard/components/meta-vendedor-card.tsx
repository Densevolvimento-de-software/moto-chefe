import { plural } from '@/lib/texto'
import type { CardMeta } from '@/lib/meta-vendedor-card'
import { SITUACAO, brl as brlInteiro } from './meta-mes-cards'

type Props = { card: CardMeta; rotuloMes: string }

function Celula({ rotulo, valor, nota }: { rotulo: string; valor: string; nota?: string }) {
  return (
    <div className="min-w-0 border-b border-border px-4 py-3 odd:border-r lg:border-b-0 lg:border-r lg:last:border-r-0">
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="mt-0.5 text-xl font-bold tabular-nums text-foreground">{valor}</p>
      {nota && <p className="mt-0.5 text-xs text-muted-foreground">{nota}</p>}
    </div>
  )
}

// Um cartão só, no lugar da faixa do topo. Os números vêm de meta-vendedor-card.ts; aqui só se escolhe o texto.
export function MetaVendedorCard({ card, rotuloMes }: Props) {
  const ritmo = card.ritmo ? SITUACAO[card.ritmo] : null
  const batida = card.ritmo === 'batida'
  const porDia = batida
    ? { valor: brlInteiro(0), nota: 'meta já batida' }
    : card.semDiaRestante
      ? { valor: 'Sem dias', nota: 'não há mais dias de venda no mês' }
      : { valor: brlInteiro(card.porDia ?? 0), nota: `em ${plural(card.diasRestantes, 'dia de venda', 'dias de venda')}` }

  return (
    <section aria-label={`Minha meta de ${rotuloMes}`} className="overflow-hidden rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3">
        <h3 className="text-sm font-semibold text-foreground">{`Minha meta de ${rotuloMes}`}</h3>
        {ritmo && <span className={`text-xs font-semibold ${ritmo.cor}`}>{ritmo.rotulo}</span>}
      </div>
      <div className="mt-2 grid grid-cols-2 lg:grid-cols-4">
        <Celula rotulo="Meta do mês" valor={brlInteiro(card.meta)} />
        <Celula rotulo="Já vendi" valor={brlInteiro(card.vendido)} />
        <Celula rotulo="Falta" valor={brlInteiro(card.faltam)} />
        <Celula rotulo="Por dia" valor={porDia.valor} nota={porDia.nota} />
      </div>
      <div
        role="progressbar"
        aria-label="Quanto da meta já foi vendido"
        aria-valuenow={Math.round(card.percentual)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mx-4 mb-3 mt-2 h-2 rounded-full bg-muted"
      >
        <span className={`block h-full rounded-full ${ritmo?.barra ?? 'bg-primary'}`} style={{ width: `${Math.min(100, card.percentual)}%` }} />
      </div>
    </section>
  )
}
