'use client'
import { useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { ConfirmarDialogo } from '@/components/confirmar-dialogo'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { ResultadoLeituraOpenFinance } from '@/lib/open-finance-contas'
import type { ResultadoAction } from '@/lib/resultado-action'
import { conferirUrlColada } from '@/lib/url-mcp'

export type Props = {
  grupoId: string
  temUrl: boolean
  /** Só o fato de haver IDs do PIX: a lista deles fica no Editar grupo. */
  temIdsPix: boolean
  /** Leitura da lista em andamento: as duas mexem na mesma lista, então uma trava a outra. */
  ocupado: boolean
  enviar: (corpo: { grupoId: string; url: string }) => Promise<ResultadoAction<ResultadoLeituraOpenFinance>>
  /** A URL nova foi gravada junto com a lista: o que a lista dizia sobre a leitura da URL antiga já não vale. */
  aoGravar: () => void
}

// O leitor de tela lê, junto com o campo, a falha (quando há), a frase de que o grupo já tem URL (quando tem) e a ajuda.
const ID_ALERTA = 'url-do-grupo-alerta'
const ID_TEM_URL = 'url-do-grupo-tem-url'
const ID_AJUDA = 'url-do-grupo-ajuda'
const FRASE_DA_TROCA = 'Este grupo já tem uma URL. A troca vale na hora em PIX, Despesas, Bancos e Cartões.'

// A URL é senha: vai só no corpo do pedido, e depois de gravar o campo esvazia. O servidor confere tudo de novo; aqui só se poupa a ida.
export function UrlDoGrupo({ grupoId, temUrl, temIdsPix, ocupado, enviar, aoGravar }: Props) {
  const router = useRouter()
  const campo = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState('')
  const [alerta, setAlerta] = useState<string | null>(null)
  const [invalido, setInvalido] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [testando, setTestando] = useState(false)
  const [confirmando, setConfirmando] = useState(false)

  // Quem corrige é o campo, então o foco fica nele. Depois de "Trocar URL" o botão que abriu a confirmação estava travado e não recebe o foco de volta.
  function mostrarFalha(frase: string) {
    setAlerta(frase)
    campo.current?.focus()
  }

  async function gravar(colada: string) {
    setConfirmando(false)
    setTestando(true)
    setStatus('Testando a URL...')
    const r = await enviar({ grupoId, url: colada })
    setTestando(false)
    setStatus(null)
    // O hook não olha o status HTTP: a recusa da rota (sessão, papel, chave, URL) chega em `r.erro`, a falha do teste em `dados.erro`.
    if (!r.ok) mostrarFalha(r.erro)
    else if (!r.dados.ok) mostrarFalha(r.dados.erro)
    else if (r.dados.situacao === 'sem_contas') mostrarFalha(r.dados.aviso)
    else {
      // Descartada: a URL mudou no meio (outra aba ou o Editar grupo). O campo fica como estava e a lista recarregada é a que vale.
      if (r.dados.situacao === 'lida') { setUrl(''); setStatus('URL gravada. Contas atualizadas.'); aoGravar() }
      router.refresh()
    }
  }

  function aoEnviar(e: FormEvent) {
    e.preventDefault()
    if (ocupado || testando) return
    setAlerta(null)
    setStatus(null)
    setInvalido(false)
    const colada = conferirUrlColada(url)
    if (!colada.ok) {
      mostrarFalha(colada.erro)
      setInvalido(true)
    } else if (temUrl) setConfirmando(true)
    else void gravar(colada.url)
  }

  return (
    <section aria-labelledby="titulo-url" className="bg-card space-y-3 rounded-lg border p-4">
      <h2 id="titulo-url" className="text-base font-semibold">URL do Open Finance do grupo</h2>
      <form onSubmit={aoEnviar} noValidate className="space-y-1">
        <Label htmlFor="url-do-grupo" className="text-muted-foreground text-xs font-normal">URL do mcp.ai do grupo</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            ref={campo} id="url-do-grupo" type="text" inputMode="url" autoComplete="off" spellCheck={false}
            placeholder="Cole a URL do mcp.ai do grupo" value={url} onChange={e => setUrl(e.target.value)}
            aria-invalid={invalido || undefined} aria-describedby={[alerta && ID_ALERTA, temUrl && ID_TEM_URL, ID_AJUDA].filter(Boolean).join(' ')} className="min-w-0 flex-1 basis-64 max-md:h-11"
          />
          <Button type="submit" disabled={ocupado || testando} className="max-sm:w-full max-md:h-11">Salvar URL</Button>
        </div>
      </form>
      {temUrl && <p id={ID_TEM_URL} className="text-info text-xs font-medium">Este grupo já tem uma URL.</p>}
      <p id={ID_AJUDA} className="text-muted-foreground text-xs">Gravada cifrada. Não volta para esta tela, não vai ao log e não aparece em erro.</p>
      <p role="status" className="text-muted-foreground text-sm empty:hidden">{status}</p>
      <p id={ID_ALERTA} role="alert" className="text-destructive text-sm empty:hidden">{alerta}</p>
      {confirmando && (
        <ConfirmarDialogo
          titulo="Trocar a URL deste grupo?" texto={FRASE_DA_TROCA + (temIdsPix ? ' Confira também os IDs em Editar grupo.' : '')}
          rotuloEnviar="Trocar URL" variante="default" ocupado={false}
          onCancelar={() => setConfirmando(false)}
          onConfirmar={() => { const colada = conferirUrlColada(url); if (colada.ok) void gravar(colada.url) }}
        />
      )}
    </section>
  )
}
