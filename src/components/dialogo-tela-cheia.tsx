'use client'

import { ArrowLeft, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

type Props = {
  aberto: boolean
  /** Voltar, X e Escape. Quem chama decide se fecha (ex.: não fecha enquanto envia). */
  onFechar: () => void
  titulo: React.ReactNode
  descricao?: React.ReactNode
  /** Enquanto envia: voltar e X ficam desabilitados. */
  travado?: boolean
  /** Clicar fora chama o onFechar. Padrão: não (diálogo com passos ou formulário longo). */
  fechaClicandoFora?: boolean
  /** Largura e altura do sm para cima (ex.: `sm:max-w-lg`). */
  className?: string
  /**
   * Janela em painel (#842): do lg para cima, preso à direita e com a altura toda; de sm a lg, modal de até 720 px; abaixo, tela
   * cheia como sempre. Vence a largura e a altura de `className`. Desligado, o diálogo é o de sempre.
   */
  lateral?: boolean
  children: React.ReactNode
}

// Depois de `className`, para a forma do painel vencer a largura e a altura que quem chama pediu para o diálogo de sempre.
const FORMA_DE_PAINEL = 'sm:h-[94dvh] sm:max-h-[94dvh] sm:max-w-[720px] lg:top-0 lg:right-0 lg:left-auto lg:h-dvh lg:max-h-none lg:w-[760px] lg:max-w-none lg:translate-x-0 lg:translate-y-0 lg:rounded-none lg:border-l lg:border-border lg:ring-0 lg:data-open:slide-in-from-right-12 lg:data-open:zoom-in-100 lg:data-closed:slide-out-to-right-12 lg:data-closed:zoom-out-100 motion-reduce:data-open:animate-none motion-reduce:data-closed:animate-none'

// O protótipo escurece o fundo do painel a ~45% (o desfoque de 4 px já vem do véu comum). Não há token de véu no globals.css e `bg-foreground`
// clarearia o tema escuro, então é preto, como o véu comum.
const VEU_DO_PAINEL = 'bg-black/45' // cor-fixa-ok: o véu escurece a página nos dois temas

/**
 * Diálogo que no celular ocupa a tela, como uma página, com a seta de voltar; do sm para cima é um
 * diálogo comum com o X.
 */
export function DialogoTelaCheia({ aberto, onFechar, titulo, descricao, travado = false, fechaClicandoFora = false, className, lateral = false, children }: Props) {
  return (
    <Dialog open={aberto} onOpenChange={o => { if (!o) onFechar() }} disablePointerDismissal={!fechaClicandoFora}>
      <DialogContent
        showCloseButton={false}
        overlayClassName={lateral ? VEU_DO_PAINEL : undefined}
        // jsdom não calcula media query: a marca é o que o teste e a Etapa 6 leem; o desenho é o CSS acima.
        data-forma={lateral ? 'painel' : undefined}
        className={cn(
          'flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 max-sm:inset-0 max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:ring-0',
          className,
          lateral && FORMA_DE_PAINEL,
        )}
      >
        <div className="flex items-center gap-2 border-b border-border px-2 py-2 sm:px-4">
          <button type="button" onClick={onFechar} disabled={travado} aria-label="Voltar" className="rounded-md p-2 text-foreground hover:bg-muted disabled:opacity-50 sm:hidden">
            <ArrowLeft className="size-5" />
          </button>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-base font-semibold">{titulo}</DialogTitle>
            {descricao && <DialogDescription className="truncate text-xs">{descricao}</DialogDescription>}
          </div>
          <button type="button" onClick={onFechar} disabled={travado} aria-label="Fechar" className="hidden rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 sm:block">
            <X className="size-5" />
          </button>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  )
}
