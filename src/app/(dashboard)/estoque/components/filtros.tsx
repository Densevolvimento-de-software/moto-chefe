'use client'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MultiSelectFiltro } from './multi-select-filtro'
import { ArrowLeftRight } from 'lucide-react'
import { STATUS_DE_ESTOQUE } from '@/lib/status-moto'

type Loja = { id: string; nome: string }
type Modelo = { id: string; modelo: string }

const DISP_DEFAULT = ['disponivel', 'reservada']

const statusOpcoes = STATUS_DE_ESTOQUE.map(s => ({ value: s.valor, label: s.rotulo }))

const dispOpcoes = [
  { value: 'disponivel', label: 'Disponível' },
  { value: 'reservada',  label: 'Reservada' },
]

type Props = {
  lojas: Loja[]
  modelos: Modelo[]
  cores: string[]
  /** Lojas escolhidas na URL, já validadas pela página (filtroDeLoja): nunca o parâmetro cru. */
  lojasEscolhidas: string[]
  lojaIdDefault: string | null
  chassiInicial: string
}

function parse(param: string | null): string[] {
  if (!param) return []
  return param.split(',').filter(Boolean)
}

export function EstoqueFiltros({ lojas, modelos, cores, lojasEscolhidas, lojaIdDefault, chassiInicial }: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [chassi, setChassi] = useState(chassiInicial)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      const params = new URLSearchParams(searchParams.toString())
      if (chassi.trim()) {
        params.set('q', chassi.trim())
      } else {
        params.delete('q')
      }
      router.push(`${pathname}?${params.toString()}`)
    }, 350)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [chassi])

  // Lê os filtros atuais da URL. Loja: a escolha validada pela página; sem escolha, a loja do próprio
  // usuário (não-admin), ou nenhuma (admin = todas as lojas do escopo).
  const lojasSel     = lojasEscolhidas.length > 0 ? lojasEscolhidas : (lojaIdDefault ? [lojaIdDefault] : [])
  const modelosSel   = parse(searchParams.get('modelo'))
  const coresSel     = parse(searchParams.get('cor'))
  const statusSel    = parse(searchParams.get('status'))
  const dispSel      = parse(searchParams.get('disponibilidade'))
  const transfSel    = searchParams.get('transf') === '1'

  function toggleTransf() {
    const params = new URLSearchParams(searchParams.toString())
    if (transfSel) params.delete('transf')
    else params.set('transf', '1')
    router.push(`${pathname}?${params.toString()}`)
  }

  function atualizar(chave: string, valores: string[]) {
    const params = new URLSearchParams(searchParams.toString())
    if (valores.length > 0) {
      params.set(chave, valores.join(','))
    } else {
      params.delete(chave)
    }
    // Quando disponibilidade é alterada, sempre registra na URL
    // (assim o usuário pode selecionar "nenhuma" para ver tudo)
    if (chave === 'disponibilidade') {
      params.set(chave, valores.join(','))
    }
    router.push(`${pathname}?${params.toString()}`)
  }

  function limpar() {
    setChassi('')
    router.push(pathname)
  }

  // Considera que há filtro ativo se qualquer param existir
  const temFiltro = searchParams.toString() !== ''

  return (
    <div className="flex flex-wrap gap-2 items-center">
      <MultiSelectFiltro
        toque
        placeholder="Modelo"
        opcoes={modelos.map(m => ({ value: m.id, label: m.modelo }))}
        selecionados={modelosSel}
        onChange={v => atualizar('modelo', v)}
        className="min-w-[12rem]"
        comBusca
      />

      <Input
        placeholder="Buscar chassi..."
        value={chassi}
        onChange={e => setChassi(e.target.value)}
        className="h-11 w-48"
      />

      <MultiSelectFiltro
        toque
        placeholder="Cor"
        opcoes={cores.map(c => ({ value: c, label: c }))}
        selecionados={coresSel}
        onChange={v => atualizar('cor', v)}
        className="min-w-[9rem]"
        comBusca
      />

      <MultiSelectFiltro
        toque
        placeholder="Loja"
        opcoes={lojas.map(l => ({ value: l.id, label: l.nome }))}
        selecionados={lojasSel}
        onChange={v => atualizar('loja', v)}
        className="min-w-[11rem]"
      />

      <MultiSelectFiltro
        toque
        placeholder="Status"
        opcoes={statusOpcoes}
        selecionados={statusSel}
        onChange={v => atualizar('status', v)}
        className="min-w-[9rem]"
      />

      <MultiSelectFiltro
        toque
        placeholder="Disponibilidade"
        opcoes={dispOpcoes}
        selecionados={dispSel}
        onChange={v => atualizar('disponibilidade', v)}
        className="min-w-[11rem]"
      />

      <Button
        variant={transfSel ? 'default' : 'outline'}
        size="sm"
        onClick={toggleTransf}
        className="h-11 gap-1.5"
        title="Mostrar só motos com transferência de loja pendente"
      >
        <ArrowLeftRight size={14} />
        Em transferência
      </Button>

      {temFiltro && (
        <Button variant="ghost" size="sm" onClick={limpar} className="h-11 text-muted-foreground">
          Limpar filtros
        </Button>
      )}
    </div>
  )
}
