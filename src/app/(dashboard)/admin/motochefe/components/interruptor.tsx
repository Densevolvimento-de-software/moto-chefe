'use client'

import { Loader2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'

// Chaves de quem está sendo gravado: a tela sabe de qual interruptor ou linha é o erro e o envio.
export const chaveDaLoja = (id: string) => `loja:${id}`
export const chaveDaConta = (id: string) => `conta:${id}`

export function Interruptor({ checado, salvando, rotuloAcessivel, rotulos, onMudar }: {
  checado: boolean
  salvando: boolean
  rotuloAcessivel: string
  rotulos: { ligado: string; desligado: string }
  onMudar: (v: boolean) => void
}) {
  return (
    <div className="flex items-center gap-2">
      {/* aria-disabled e não disabled: o disabled tira o foco de quem acabou de acionar o interruptor. O Switch ignora a mudança sozinho. */}
      <Switch
        checked={checado}
        aria-disabled={salvando || undefined}
        onCheckedChange={onMudar}
        aria-label={rotuloAcessivel}
      />
      {/* A região existe antes da mudança: o leitor de tela anuncia o "Salvando" quando o texto entra. */}
      <span role="status" className="text-sm">
        {salvando
          ? <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" aria-hidden />Salvando</span>
          : (checado ? rotulos.ligado : rotulos.desligado)}
      </span>
    </div>
  )
}
