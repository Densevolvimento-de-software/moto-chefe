import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button'

// Dentro do layout do sistema (com menu): é o que notFound() mostra nas telas de liberação desligada.
export default function NotFound() {
  return (
    <div data-tela="nao-encontrada" className="mx-auto flex max-w-md flex-col items-start gap-4 py-16">
      <h1 className="text-2xl font-semibold text-foreground">Página não encontrada</h1>
      <p className="text-sm text-muted-foreground">Confira o endereço ou volte para a tela inicial.</p>
      <Link href="/dashboard" className={buttonVariants()}>Voltar ao início</Link>
    </div>
  )
}
