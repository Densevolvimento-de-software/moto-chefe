'use client'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SheetTitle } from '@/components/ui/sheet'
import { GavetaDeBaixo } from '@/components/gaveta-de-baixo'
import { MultiSelectFiltro } from './multi-select-filtro'
import { ArrowLeftRight, Funnel } from 'lucide-react'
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
  const [gavetaAberta, setGavetaAberta] = useState(false)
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

  // Quantos filtros estão ativos: o número no botão Filtros do celular.
  const ativos = [modelosSel, coresSel, statusSel, dispSel, lojasEscolhidas].filter(l => l.length > 0).length
    + (transfSel ? 1 : 0) + (chassi.trim() ? 1 : 0)

  const buscaChassi = (classe: string) => (
    <Input
      placeholder="Buscar chassi..."
      value={chassi}
      onChange={e => setChassi(e.target.value)}
      className={classe}
    />
  )

  // Os mesmos filtros na barra (desktop) e na gaveta (celular): só a largura muda.
  function campos(paraGaveta: boolean) {
    const largura = (barra: string) => (paraGaveta ? 'w-full' : barra)
    return {
      modelo: (
        <MultiSelectFiltro
          toque
          placeholder="Modelo"
          opcoes={modelos.map(m => ({ value: m.id, label: m.modelo }))}
          selecionados={modelosSel}
          onChange={v => atualizar('modelo', v)}
          className={largura('min-w-[12rem]')}
          comBusca
        />
      ),
      cor: (
        <MultiSelectFiltro
          toque
          placeholder="Cor"
          opcoes={cores.map(c => ({ value: c, label: c }))}
          selecionados={coresSel}
          onChange={v => atualizar('cor', v)}
          className={largura('min-w-[9rem]')}
          comBusca
        />
      ),
      loja: (
        <MultiSelectFiltro
          toque
          placeholder="Loja"
          opcoes={lojas.map(l => ({ value: l.id, label: l.nome }))}
          selecionados={lojasSel}
          onChange={v => atualizar('loja', v)}
          className={largura('min-w-[11rem]')}
        />
      ),
      status: (
        <MultiSelectFiltro
          toque
          placeholder="Status"
          opcoes={statusOpcoes}
          selecionados={statusSel}
          onChange={v => atualizar('status', v)}
          className={largura('min-w-[9rem]')}
        />
      ),
      disponibilidade: (
        <MultiSelectFiltro
          toque
          placeholder="Disponibilidade"
          opcoes={dispOpcoes}
          selecionados={dispSel}
          onChange={v => atualizar('disponibilidade', v)}
          className={largura('min-w-[11rem]')}
        />
      ),
      transf: (
        <Button
          variant={transfSel ? 'default' : 'outline'}
          size="sm"
          onClick={toggleTransf}
          className={paraGaveta ? 'h-11 w-full gap-1.5' : 'h-11 gap-1.5'}
          title="Mostrar só motos com transferência de loja pendente"
        >
          <ArrowLeftRight size={14} />
          Em transferência
        </Button>
      ),
    }
  }
  const naBarra = campos(false)
  const naGaveta = campos(true)

  return (
    <>
      {/* Celular: busca à vista e o botão Filtros. O resto dos filtros vai para a gaveta (abaixo do desktop). */}
      <div className="flex gap-2 lg:hidden">
        {buscaChassi('h-11 min-w-0 flex-1')}
        <Button type="button" variant="outline" aria-expanded={gavetaAberta} onClick={() => setGavetaAberta(true)} className="h-11 gap-1.5">
          <Funnel className="size-4" /> Filtros
          {ativos > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground">{ativos}</span>}
        </Button>
      </div>

      <GavetaDeBaixo aberta={gavetaAberta} onAbertaChange={setGavetaAberta}>
        <SheetTitle className="mb-3 text-base">Filtros</SheetTitle>
        <div className="space-y-3">
          {naGaveta.loja}
          {naGaveta.modelo}
          {naGaveta.cor}
          {naGaveta.status}
          {naGaveta.disponibilidade}
          {naGaveta.transf}
          <div className="flex gap-2 pt-2">
            <Button type="button" variant="outline" onClick={limpar} className="h-11 flex-1">Limpar</Button>
            <Button type="button" onClick={() => setGavetaAberta(false)} className="h-11 flex-1">Ver motos</Button>
          </div>
        </div>
      </GavetaDeBaixo>

      <div className="hidden flex-wrap items-center gap-2 lg:flex">
        {naBarra.modelo}
        {buscaChassi('h-11 w-48')}
        {naBarra.cor}
        {naBarra.loja}
        {naBarra.status}
        {naBarra.disponibilidade}
        {naBarra.transf}
        {temFiltro && (
          <Button variant="ghost" size="sm" onClick={limpar} className="h-11 text-muted-foreground">
            Limpar filtros
          </Button>
        )}
      </div>
    </>
  )
}
