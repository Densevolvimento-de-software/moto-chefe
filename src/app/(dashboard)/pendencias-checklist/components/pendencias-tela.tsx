import { Kpi } from '@/components/kpi'
import { diaBrt, inicioDoDiaBrt } from '@/lib/data-venda'
import { metricasDasPendencias, type PendenciaChecklist } from '@/lib/pendencias-checklist'
import { INICIO_REGRA_DOCUMENTOS } from '@/lib/pendencias-venda'

type Metricas = ReturnType<typeof metricasDasPendencias>

const DESDE = diaBrt(inicioDoDiaBrt(INICIO_REGRA_DOCUMENTOS).toISOString())
const SEM_MODELO = 'Modelo não informado'

export function PendenciasTela({ metricas, pendencias }: { metricas: Metricas; pendencias: readonly PendenciaChecklist[] }) {
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold text-foreground">Pendências de checklist</h1>
        <p className="text-sm text-muted-foreground">
          Vendas em que o cliente marcou NÃO em alguma pergunta da checklist de entrega. Conta desde {DESDE}, pela data da venda.
        </p>
      </header>

      <div className="grid grid-cols-3 gap-2 lg:gap-3">
        <Kpi faixa={false} tom="neutro" titulo="Com pendência" valor={metricas.comPendencia} />
        <Kpi faixa={false} tom="aviso" titulo="Abertas" valor={metricas.abertas} />
        <Kpi faixa={false} tom="neutro" titulo="Tratadas" valor={metricas.tratadas} />
      </div>

      <section className="space-y-3">
        <h2 className="text-base font-semibold text-foreground">Abertas ({pendencias.length})</h2>
        {pendencias.length === 0 ? (
          <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">Nenhuma venda com pendência.</p>
        ) : (
          <>
            <TabelaDePendencias pendencias={pendencias} />
            <CartoesDePendencias pendencias={pendencias} />
          </>
        )}
      </section>
    </div>
  )
}

function ItensNao({ itens }: { itens: readonly string[] }) {
  return (
    <ul className="list-disc space-y-0.5 pl-4 text-sm text-foreground">
      {itens.map(item => <li key={item}>{item}</li>)}
    </ul>
  )
}

function TabelaDePendencias({ pendencias }: { pendencias: readonly PendenciaChecklist[] }) {
  return (
    <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Nº</th>
            <th className="px-3 py-2 font-medium">Data</th>
            <th className="px-3 py-2 font-medium">Loja</th>
            <th className="px-3 py-2 font-medium">Moto e cliente</th>
            <th className="px-3 py-2 font-medium">Marcado NÃO</th>
          </tr>
        </thead>
        <tbody>
          {pendencias.map(p => (
            <tr key={p.vendaId} className="border-t border-border align-top">
              <td className="px-3 py-2 text-muted-foreground">#{p.numero}</td>
              <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{diaBrt(p.dataVenda.toISOString())}</td>
              <td className="whitespace-nowrap px-3 py-2">{p.lojaNome}</td>
              <td className="px-3 py-2">
                <span className="block font-medium text-foreground">{p.modelo ?? SEM_MODELO}</span>
                <span className="text-muted-foreground">{p.clienteNome}</span>
              </td>
              <td className="px-3 py-2"><ItensNao itens={p.itens} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CartoesDePendencias({ pendencias }: { pendencias: readonly PendenciaChecklist[] }) {
  return (
    <ul className="space-y-3 md:hidden">
      {pendencias.map(p => (
        <li key={p.vendaId} className="rounded-lg border border-border bg-card p-4">
          <div className="flex justify-between gap-2 text-xs text-muted-foreground">
            <span>#{p.numero} · {diaBrt(p.dataVenda.toISOString())}</span>
            <span>{p.lojaNome}</span>
          </div>
          <p className="mt-1 font-medium text-foreground">{p.modelo ?? SEM_MODELO}</p>
          <p className="text-sm text-muted-foreground">{p.clienteNome}</p>
          <p className="mt-3 text-xs text-muted-foreground">Marcado NÃO:</p>
          <ItensNao itens={p.itens} />
        </li>
      ))}
    </ul>
  )
}
