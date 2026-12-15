'use client'
import { CepInput } from '@/components/ui/cep-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

// Os 4 campos de uma loja nova (#632): o Nova Loja e a 1ª loja do Novo Grupo pedem os mesmos. Ficam em admin/components, como os do CNPJ.
export type DadosDaLoja = { nome: string; cidade: string; endereco: string; cep: string }
export const LOJA_EM_BRANCO: DadosDaLoja = { nome: '', cidade: '', endereco: '', cep: '' }

export function CamposDaLoja({ idBase, valores, onChange }: { idBase: string; valores: DadosDaLoja; onChange: (campo: keyof DadosDaLoja, valor: string) => void }) {
  return (
    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-nome`} className="text-xs">Nome *</Label>
        <Input id={`${idBase}-nome`} value={valores.nome} onChange={e => onChange('nome', e.target.value)} className="h-9 text-sm" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-cidade`} className="text-xs">Cidade *</Label>
        <Input id={`${idBase}-cidade`} value={valores.cidade} onChange={e => onChange('cidade', e.target.value)} className="h-9 text-sm" />
      </div>
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${idBase}-endereco`} className="text-xs">Endereço *</Label>
        <Input id={`${idBase}-endereco`} value={valores.endereco} onChange={e => onChange('endereco', e.target.value)} className="h-9 text-sm" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-cep`} className="text-xs">CEP</Label>
        <CepInput id={`${idBase}-cep`} value={valores.cep} onChange={valor => onChange('cep', valor)} className="h-9 text-sm" />
      </div>
    </div>
  )
}
