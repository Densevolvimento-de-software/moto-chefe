import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/**
 * Um campo de premissa: rótulo visível, o que se digita e a unidade ao lado. Texto livre no padrão brasileiro (`validarPremissas`
 * lê); `invalido` marca o campo e escreve o aviso ao lado, para a cor não ser o único sinal.
 */
export function CampoDePremissa({ id, rotulo, unidade, valor, invalido, inteiro, aoMudar }: {
  id: string
  rotulo: string
  unidade: string
  valor: string
  invalido: boolean
  inteiro?: boolean
  aoMudar: (valor: string) => void
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{rotulo}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          inputMode={inteiro ? 'numeric' : 'decimal'}
          autoComplete="off"
          className="h-11 sm:h-8"
          value={valor}
          aria-invalid={invalido}
          aria-describedby={invalido ? `${id}-aviso` : undefined}
          onChange={e => aoMudar(e.target.value)}
        />
        <span className="w-11 shrink-0 text-xs text-muted-foreground">{unidade}</span>
      </div>
      {invalido && <p id={`${id}-aviso`} className="text-xs text-destructive">Valor inválido.</p>}
    </div>
  )
}
