'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Printer } from 'lucide-react'

export type LojaDoFiltro = { id: string; nome: string; ativa: boolean }

/**
 * Mês, aba e loja vivem na URL, não em estado: assim o botão Imprimir carrega o mesmo
 * recorte que está na tela, e o link do DRE de um mês específico pode ser colado
 * num e-mail. "Todas as lojas" tira o parâmetro `loja` da URL.
 */
export function DreFiltros({
  mes,
  aba,
  lojas,
  lojaAtual,
}: {
  mes: string
  aba: 'lojas' | 'evolucao'
  lojas: LojaDoFiltro[]
  lojaAtual: string | null
}) {
  const router = useRouter()
  const params = useSearchParams()

  function ir(chave: string, valor: string | null) {
    const p = new URLSearchParams(params.toString())
    if (valor) p.set(chave, valor)
    else p.delete(chave)
    router.push(`/admin/dre?${p.toString()}`)
  }

  const abaCls = (v: string) =>
    `rounded-full px-3 py-1 text-sm transition-colors ${
      aba === v ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:bg-border'
    }`

  const imprimir = new URLSearchParams({ mes, aba })
  if (lojaAtual) imprimir.set('loja', lojaAtual)

  return (
    <div className="flex flex-wrap items-center gap-3">
      <input
        type="month"
        value={mes}
        onChange={e => ir('mes', e.target.value)}
        className="h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:flex-auto"
      />
      <div className="flex gap-1">
        <button onClick={() => ir('aba', 'lojas')} className={abaCls('lojas')}>Por loja</button>
        <button onClick={() => ir('aba', 'evolucao')} className={abaCls('evolucao')}>Evolução</button>
      </div>
      <select
        value={lojaAtual ?? ''}
        onChange={e => ir('loja', e.target.value || null)}
        aria-label="Loja"
        className="h-9 min-w-44 rounded-md border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:basis-full max-sm:grow"
      >
        <option value="">Todas as lojas</option>
        {lojas.map(l => (
          <option key={l.id} value={l.id}>{l.ativa ? l.nome : `${l.nome} (inativa)`}</option>
        ))}
      </select>
      <Link
        href={`/dre/imprimir?${imprimir.toString()}`}
        target="_blank"
        className="ml-auto max-sm:ml-0 inline-flex items-center gap-1.5 rounded-md border px-3 h-9 text-sm text-muted-foreground hover:bg-muted"
      >
        <Printer size={14} /> Imprimir
      </Link>
    </div>
  )
}
