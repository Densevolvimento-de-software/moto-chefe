'use client'
import { useEffect, useRef, useState } from 'react'
import { FileCheck, X } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { MAX_COMPROVANTES_SINAL, recusaDosComprovantesSinal } from '@/lib/comprovante-sinal'
import { recusaDoComprovante } from '@/lib/comprovante-caixa'
import { comprimirImagem } from '@/lib/comprimir-imagem'

type Props = {
  arquivos: File[]
  onChange: (arquivos: File[]) => void
  /** Avisa o formulário enquanto as fotos são comprimidas: o confirmar espera, senão a foto não vai junto. */
  onComprimindo?: (comprimindo: boolean) => void
}

/**
 * Comprovantes do sinal da demanda (controlado). Cada escolha soma à lista; o servidor confere de novo com a
 * mesma regra (recusaDosComprovantesSinal). Visual do campo de comprovante do Novo lançamento de caixa.
 * Fotos são comprimidas antes de entrar na lista (a soma tem teto de 4MB); enquanto isso o campo fica travado
 * e `onComprimindo` avisa o formulário para travar o confirmar.
 */
export function ComprovantesSinalCampo({ arquivos, onChange, onComprimindo }: Props) {
  const [comprimindo, setComprimindoLocal] = useState(false)
  // Campo desmontado no meio da compressão (desmarcou "Já recebi um sinal"): o resultado é descartado,
  // senão os arquivos voltariam para a lista já limpa.
  const montado = useRef(true)
  const avisar = useRef(onComprimindo)
  useEffect(() => { avisar.current = onComprimindo })
  useEffect(() => {
    montado.current = true
    return () => { montado.current = false; avisar.current?.(false) }
  }, [])

  function setComprimindo(v: boolean) {
    setComprimindoLocal(v)
    avisar.current?.(v)
  }
  const recusa = arquivos.length > 0 ? recusaDosComprovantesSinal(arquivos) : null

  async function escolher(e: React.ChangeEvent<HTMLInputElement>) {
    const escolhidos = Array.from(e.target.files ?? [])
    // Limpa o campo para a mesma foto poder ser escolhida de novo depois de removida.
    e.target.value = ''
    if (escolhidos.length === 0) return
    setComprimindo(true)
    try {
      // comprimirImagem não lança: na falha, devolve o original.
      const novos = await Promise.all(escolhidos.map(comprimirImagem))
      if (montado.current) onChange([...arquivos, ...novos])
    } finally {
      if (montado.current) setComprimindo(false)
    }
  }

  return (
    <div className="space-y-2">
      <Label>Comprovante do sinal <span className="text-destructive">*</span></Label>
      <p className="text-xs text-muted-foreground">
        1 a {MAX_COMPROVANTES_SINAL} arquivos: foto ou PDF do comprovante (no dinheiro, o recibo assinado)
      </p>
      {arquivos.map((arquivo, i) => {
        const ruim = recusaDoComprovante(arquivo) !== null
        const cor = ruim ? 'text-destructive' : 'text-success'
        return (
          <div
            key={`${i}-${arquivo.name}`}
            className={`flex items-center gap-2 border rounded-md px-3 py-2 ${ruim ? 'bg-destructive/10 border-destructive/30' : 'bg-success/10 border-success/30'}`}
          >
            <FileCheck size={16} className={`${cor} shrink-0`} />
            <span className={`text-sm ${cor} truncate flex-1`}>{arquivo.name}</span>
            <span className={`text-xs ${cor}`}>{(arquivo.size / 1024).toFixed(0)} KB</span>
            <button
              type="button"
              aria-label={`Remover ${arquivo.name}`}
              disabled={comprimindo}
              onClick={() => onChange(arquivos.filter((_, j) => j !== i))}
              className={`${cor} hover:text-destructive p-0.5`}
            >
              <X size={14} />
            </button>
          </div>
        )
      })}
      {arquivos.length < MAX_COMPROVANTES_SINAL && (
        <input
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,application/pdf"
          onChange={escolher}
          disabled={comprimindo}
          className="block w-full text-sm text-muted-foreground file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-medium file:bg-muted file:text-foreground hover:file:bg-border cursor-pointer disabled:cursor-wait disabled:opacity-50"
        />
      )}
      {comprimindo && <p className="text-xs text-muted-foreground">Preparando as fotos...</p>}
      {recusa && <p className="text-sm text-destructive">{recusa}</p>}
    </div>
  )
}

/** FormData que as actions do sinal leem: um `file` por comprovante. */
export function formDataDosComprovantes(arquivos: File[]): FormData {
  const fd = new FormData()
  for (const arquivo of arquivos) fd.append('file', arquivo)
  return fd
}
