import { plural } from '@/lib/texto'
import type { CardMeta } from '@/lib/meta-vendedor-card'
import { Celula, SITUACAO, brl as brlInteiro } from './meta-mes-cards'

type Props = { card: CardMeta; rotuloMes: string }

// Cartão da meta própria, logo abaixo da faixa do topo (#444). Os números vêm de meta-vendedor-card.ts; aqui só se escolhe o texto.
export function MetaVendedorCard({ card, rotuloMes }: Props) {
  const ritmo = card.ritmo ? SITUACAO[card.ritmo] : null
  const batida = card.ritmo === 'batida'
  const porDia = batida
    ? { valor: 'Meta batida', nota: undefined }
    : card.semDiaRestante
      ? { valor: 'Sem dias', nota: 'não há mais dias de venda no mês' }
      : { valor: brlInteiro(card.porDia ?? 0), nota: `em ${plural(card.diasRestantes, 'dia de venda', 'dias de venda')}` }

  return (
    <section aria-label={`Minha meta de ${rotuloMes}`} className="overflow-hidden rounded-md border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3">
        <h3 className="text-sm font-semibold text-foreground">{`Minha meta de ${rotuloMes}`}</h3>
        {ritmo && <span className={`text-xs font-semibold ${ritmo.cor}`}>{ritmo.rotulo}</span>}
      </div>
      <div
        role="progressbar"
        aria-label="Quanto da meta já foi vendido"
        aria-valuenow={Math.round(card.percentual)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="mx-4 mt-2 h-2 rounded-full bg-muted"
      >
        <span className={`block h-full rounded-full ${ritmo?.barra ?? 'bg-primary'}`} style={{ width: `${Math.min(100, card.percentual)}%` }} />
      </div>
      <div className="mt-3 grid grid-cols-2 lg:grid-cols-4">
        <Celula rotulo="Meta do mês">{brlInteiro(card.meta)}</Celula>
        <Celula rotulo="Já vendi">{brlInteiro(card.vendido)}</Celula>
        <Celula rotulo="Falta">{brlInteiro(card.faltam)}</Celula>
        <Celula rotulo="Por dia" nota={porDia.nota}>{porDia.valor}</Celula>
      </div>
    </section>
  )
}
