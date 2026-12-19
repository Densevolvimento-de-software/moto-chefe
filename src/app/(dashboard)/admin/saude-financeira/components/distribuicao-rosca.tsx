'use client'

import { Cell, Pie, PieChart } from 'recharts'

/** `cor` é a variável do globals.css (`var(--chart-N)`), como nos outros gráficos do app. */
export type Fatia = { rotulo: string; valor: number; cor: string }

const LADO = 160

/**
 * Só o desenho da rosca, com o total no centro. Quem lê a distribuição (leitor de tela, teste) é a legenda da tela, com contagem
 * e percentual de cada fatia: por isso o gráfico fica escondido da árvore de acessibilidade e nenhuma fatia depende só da cor.
 */
export function DistribuicaoRosca({ fatias, total }: { fatias: Fatia[]; total: number }) {
  return (
    <div aria-hidden="true" className="relative shrink-0" style={{ width: LADO, height: LADO }}>
      <PieChart width={LADO} height={LADO}>
        <Pie data={fatias} dataKey="valor" nameKey="rotulo" innerRadius="74%" outerRadius="96%" startAngle={90} endAngle={-270}
          stroke="var(--card)" strokeWidth={2} isAnimationActive={false}>
          {fatias.map(f => <Cell key={f.rotulo} fill={f.cor} />)}
        </Pie>
      </PieChart>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <b className="text-3xl font-bold tabular-nums">{total}</b>
        <span className="text-xs text-muted-foreground">unidades</span>
      </div>
    </div>
  )
}
