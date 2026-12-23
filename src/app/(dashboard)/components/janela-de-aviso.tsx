'use client'
import { useRef, type ReactNode } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'

type Props = {
  titulo: string
  subtitulo?: string
  textoDoBotao: string
  ocupado?: boolean
  aoConfirmar: () => void
  botaoSecundario?: { texto: string; aoClicar: () => void }
  erro?: string
  children: ReactNode
}

/**
 * Moldura das janelas que aparecem ao entrar (comunicado, Novidades da versão): sem X, não fecha
 * clicando fora nem com Esc, só pelos botões; o texto rola dentro da janela.
 */
export function JanelaDeAviso({ titulo, subtitulo, textoDoBotao, ocupado = false, aoConfirmar, botaoSecundario, erro, children }: Props) {
  const principal = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open onOpenChange={() => {}} disablePointerDismissal>
      {/* O secundário vem 1º no DOM (à esquerda; embaixo no celular) e receberia o foco padrão:
          um Enter ao abrir o acionaria. */}
      <DialogContent className="sm:max-w-lg" showCloseButton={false} initialFocus={botaoSecundario && principal}>
        <DialogHeader>
          <DialogTitle className="text-lg">{titulo}</DialogTitle>
          {subtitulo && <p className="text-xs text-muted-foreground mt-1">{subtitulo}</p>}
        </DialogHeader>
        <div className="max-h-72 overflow-y-auto text-sm text-foreground py-2 leading-relaxed">
          {children}
        </div>
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        <DialogFooter>
          {botaoSecundario && (
            <Button variant="outline" wrap onClick={botaoSecundario.aoClicar} disabled={ocupado} className="w-full sm:w-auto">
              {botaoSecundario.texto}
            </Button>
          )}
          <Button ref={principal} onClick={aoConfirmar} disabled={ocupado} className="w-full sm:w-auto">
            {textoDoBotao}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
