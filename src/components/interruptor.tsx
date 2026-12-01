'use client'

import { Check, Loader2 } from 'lucide-react'
import { Switch } from '@/components/ui/switch'

export function Interruptor({ checado, salvando, salvo = false, travado = false, rotuloAcessivel, rotulos, onMudar }: {
  checado: boolean
  salvando: boolean
  /** Acabou de gravar: mostra "Salvo" no lugar do rótulo por um tempo (quem chama decide quanto). */
  salvo?: boolean
  /** Não aceita mudança agora (outra gravação da tela está em andamento), sem mostrar "Salvando". */
  travado?: boolean
  rotuloAcessivel: string
  rotulos: { ligado: string; desligado: string }
  onMudar: (v: boolean) => void
}) {
  return (
    <div className="flex items-center gap-2">
      {/* aria-disabled e não disabled: o disabled tira o foco de quem acabou de acionar o interruptor. O Switch ignora a mudança sozinho. */}
      <Switch
        checked={checado}
        aria-disabled={salvando || travado || undefined}
        onCheckedChange={onMudar}
        aria-label={rotuloAcessivel}
      />
      {/* A região existe antes da mudança: o leitor de tela anuncia o "Salvando" quando o texto entra. */}
      <span role="status" className="text-sm">
        {salvando
          ? <span className="inline-flex items-center gap-1.5"><Loader2 className="size-3.5 animate-spin" aria-hidden />Salvando</span>
          : salvo
            ? <span className="text-primary-text inline-flex items-center gap-1.5"><Check className="size-3.5" aria-hidden />Salvo</span>
            : (checado ? rotulos.ligado : rotulos.desligado)}
      </span>
    </div>
  )
}
