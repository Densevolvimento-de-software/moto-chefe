'use client'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useTransition } from 'react'
import { hrefComFiltro } from '@/lib/folha-tela'

/**
 * Seletor de loja da tela, que troca o `?loja=` da URL e deixa os demais filtros. Folha e Precificação/Simulador (#882) usam o mesmo.
 * `todas` põe a opção "Todas as lojas" (valor vazio, que tira o filtro); sem ela a tela sempre abre numa loja.
 * `rotulo` põe o título acima do campo, para a tela que não tem o próprio.
 */
export function SeletorDeLoja({ lojas, lojaAtual, todas = false, rotulo, className = '' }: {
  lojas: { id: string; nome: string }[]
  lojaAtual: string
  todas?: boolean
  rotulo?: string
  className?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [pendente, startTransition] = useTransition()

  const campo = (
    // <select> nativo de propósito: o <Select> do projeto mostra o value cru
    // quando ele difere do rótulo (id da loja vs nome).
    <select
      aria-label="Loja"
      value={lojaAtual}
      onChange={e => startTransition(() => router.push(hrefComFiltro(pathname, searchParams.toString(), 'loja', e.target.value)))}
      disabled={pendente}
      className={`h-11 w-full rounded-md border border-input bg-transparent px-3 text-sm ${className}`}
    >
      {todas && <option value="">Todas as lojas</option>}
      {lojas.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
    </select>
  )
  if (!rotulo) return campo
  return (
    <div className="flex w-full flex-col gap-1 sm:max-w-xs">
      <span className="text-xs font-medium text-muted-foreground">{rotulo}</span>
      {campo}
    </div>
  )
}
