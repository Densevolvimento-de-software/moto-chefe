'use client'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Filter } from 'lucide-react'
import { grupoTemVariosCnpjs, rotuloDoCnpj } from '@/lib/grupo-cnpj'

/**
 * Período, emitente, chave/número, "só não lançadas" e, com 2 ou mais CNPJs no
 * grupo, o CNPJ que recebeu a nota — tudo na URL (searchParams), não em estado:
 * o recorte pode ser colado num e-mail e sobrevive ao refresh, como o resto do
 * sistema (ver EstoqueFiltros). `cnpjInicial` já vem conferido contra a lista
 * do grupo pela página.
 */
export function RadarFiltros({
  deInicial,
  ateInicial,
  emitenteInicial,
  buscaInicial,
  cnpjs = [],
  cnpjInicial = '',
}: {
  deInicial: string
  ateInicial: string
  emitenteInicial: string
  buscaInicial: string
  cnpjs?: { id: string; cnpj: string; razaoSocial: string | null; ativo: boolean }[]
  cnpjInicial?: string
}) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const urlAtual = searchParams.toString()

  const [emitente, setEmitente] = useState(emitenteInicial)
  const [busca, setBusca] = useState(buscaInicial)
  const [cnpj, setCnpj] = useState(cnpjInicial)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Os últimos parâmetros PEDIDOS. A navegação do Next demora: até a página responder, `searchParams` ainda é a URL de antes, e montar a
  // próxima mudança a partir dela desfaz a anterior (escolher o CNPJ e logo digitar no Emitente perdia o CNPJ). Toda mudança parte daqui e
  // o atualiza; quando a URL muda (a página respondeu, ou o usuário voltou pelo navegador, sem pedido nosso), o que vale é a URL.
  const pedidos = useRef(urlAtual)
  useEffect(() => { pedidos.current = urlAtual }, [urlAtual])
  // O seletor de CNPJ guarda a escolha até a página responder; depois mostra o que ela devolveu, mesmo que a escolha não tenha chegado à URL.
  useEffect(() => { setCnpj(cnpjInicial) }, [urlAtual, cnpjInicial])

  function pedir(proximos: URLSearchParams) {
    const consulta = proximos.toString()
    if (consulta === pedidos.current) return // nada mudou em relação ao último pedido (abrir a tela, ou "Limpar filtros" durante a espera)
    pedidos.current = consulta
    router.push(consulta ? `${pathname}?${consulta}` : pathname)
  }

  function alterar(mudar: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(pedidos.current)
    mudar(params)
    pedir(params)
  }

  // Debounce dos dois campos de texto juntos: digitar num não pode disparar
  // navegação enquanto o outro ainda está sendo editado na mesma leva.
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      alterar(params => {
        if (emitente.trim()) params.set('emitente', emitente.trim()); else params.delete('emitente')
        if (busca.trim()) params.set('busca', busca.trim()); else params.delete('busca')
      })
    }, 350)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [emitente, busca])

  function atualizarParametro(chave: 'de' | 'ate' | 'cnpj', valor: string) {
    alterar(params => { if (valor) params.set(chave, valor); else params.delete(chave) })
  }

  // O botão mostra o que a página já tem (a URL); o clique decide pelo último pedido, para dois cliques seguidos ligarem e desligarem.
  const pendentesAtivo = searchParams.get('pendentes') === '1'
  function togglePendentes() {
    alterar(params => { if (params.get('pendentes') === '1') params.delete('pendentes'); else params.set('pendentes', '1') })
  }

  function limpar() {
    setEmitente('')
    setBusca('')
    setCnpj('')
    pedir(new URLSearchParams())
  }

  const temFiltro = urlAtual !== ''

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-1.5">
        <Input
          type="date"
          value={deInicial}
          onChange={e => atualizarParametro('de', e.target.value)}
          className="h-9 w-36"
        />
        <span className="text-xs text-muted-foreground">até</span>
        <Input
          type="date"
          value={ateInicial}
          onChange={e => atualizarParametro('ate', e.target.value)}
          className="h-9 w-36"
        />
      </div>

      {grupoTemVariosCnpjs(cnpjs) && (
        // Select nativo: o valor é o id do CNPJ e o Select do design system mostraria o UUID.
        // 44 px abaixo de `lg` (alvo de toque no celular e no tablet); a partir de `lg`, a altura do resto do filtro.
        <select
          value={cnpj}
          onChange={e => { setCnpj(e.target.value); atualizarParametro('cnpj', e.target.value) }}
          aria-label="CNPJ que recebeu a nota"
          className="h-11 w-full rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-72 lg:h-9"
        >
          <option value="">Todos os CNPJs</option>
          {cnpjs.map(c => (
            <option key={c.id} value={c.id}>{rotuloDoCnpj(c)}{c.ativo ? '' : ' (inativo)'}</option>
          ))}
        </select>
      )}

      <Input
        placeholder="Emitente..."
        value={emitente}
        onChange={e => setEmitente(e.target.value)}
        className="h-9 w-44"
      />

      <Input
        placeholder="Chave ou número..."
        value={busca}
        onChange={e => setBusca(e.target.value)}
        className="h-9 w-44"
      />

      <Button
        variant={pendentesAtivo ? 'default' : 'outline'}
        size="sm"
        onClick={togglePendentes}
        className="h-9 gap-1.5"
        title="Mostrar só notas que ainda não viraram entrada no estoque"
      >
        <Filter size={14} />
        Só não lançadas
      </Button>

      {temFiltro && (
        <Button variant="ghost" size="sm" onClick={limpar} className="text-muted-foreground">
          Limpar filtros
        </Button>
      )}
    </div>
  )
}
