import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/** O botão de ação de um grupo da lista: só o ícone na tabela (com o `title`), ícone e texto no cartão do celular, onde o toque pede um alvo maior. */
export function BotaoDaLista({ icone, rotulo, titulo, comTexto, onClick }: { icone: ReactNode; rotulo: string; titulo: string; comTexto?: boolean; onClick: () => void }) {
  return comTexto
    ? <Button type="button" variant="outline" onClick={onClick}>{icone}{rotulo}</Button>
    : <button type="button" onClick={onClick} className="text-muted-foreground hover:text-foreground p-1" title={titulo}>{icone}</button>
}
