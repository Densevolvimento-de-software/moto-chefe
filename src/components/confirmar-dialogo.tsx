'use client'

import type { ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AREA_DE_TOQUE_NO_CELULAR } from '@/components/area-de-toque'

// Confirmação de uma ação sem volta imediata. Sem o X e sem clique fora; Escape só fecha quando não há envio.
// O botão que confirma é vermelho (tira dado) ou, com variante "default", o primário (liga algo).
export function ConfirmarDialogo({ titulo, texto, rotuloEnviar, rotuloEnviando, variante = 'destructive', ocupado, onCancelar, onConfirmar, children }: {
  titulo: string
  texto: string
  rotuloEnviar: string
  /** Texto do botão enquanto envia ("Ligando"); sem ele o rótulo não muda. */
  rotuloEnviando?: string
  variante?: 'destructive' | 'default'
  ocupado: boolean
  onCancelar: () => void
  onConfirmar: () => void
  /** Conteúdo entre o texto e os botões (ex.: as opções de uma escolha). */
  children?: ReactNode
}) {
  return (
    <Dialog open onOpenChange={aberto => { if (!aberto && !ocupado) onCancelar() }} disablePointerDismissal>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{texto}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button type="button" variant="outline" className={AREA_DE_TOQUE_NO_CELULAR} disabled={ocupado} onClick={onCancelar}>Cancelar</Button>
          <Button type="button" variant={variante} className={AREA_DE_TOQUE_NO_CELULAR} disabled={ocupado} onClick={onConfirmar}>
            {ocupado && rotuloEnviando ? <><Loader2 className="size-3.5 animate-spin" aria-hidden />{rotuloEnviando}</> : rotuloEnviar}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
