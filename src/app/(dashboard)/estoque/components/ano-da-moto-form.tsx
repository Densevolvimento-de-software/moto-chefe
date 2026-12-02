import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { AnosDaNota } from '@/lib/notagateway/veiculo'

/** O ano da moto que não é ciclomotor (#439). `erro` aparece só com o ano já digitado e inválido. */
export type AnoDaNota = {
  anos: AnosDaNota
  erro: string | null
  /** Ano faltando ou inválido: a nota não sai. */
  falta: boolean
  onChange: (patch: Partial<AnosDaNota>) => void
}

export function AnoDaMotoForm({ anoDaNota }: { anoDaNota: AnoDaNota }) {
  const { anos, erro, onChange } = anoDaNota
  return (
    <div className="space-y-3">
      <div>
        <p className="font-medium">Ano do veículo</p>
        <p className="text-sm text-muted-foreground">Vai na observação da nota. Use o ano que está no documento da moto.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="ano-fabricacao">Ano de fabricação</Label>
          <Input id="ano-fabricacao" inputMode="numeric" placeholder="2026" value={anos.anoFabricacao} onChange={e => onChange({ anoFabricacao: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ano-modelo">Ano do modelo</Label>
          <Input id="ano-modelo" inputMode="numeric" placeholder="2027" value={anos.anoModelo} onChange={e => onChange({ anoModelo: e.target.value })} />
        </div>
      </div>
      {erro
        ? <p className="whitespace-pre-line text-sm text-destructive">{erro}</p>
        : <p className="text-xs text-muted-foreground">Modelo igual ao de fabricação ou um ano depois.</p>}
    </div>
  )
}
