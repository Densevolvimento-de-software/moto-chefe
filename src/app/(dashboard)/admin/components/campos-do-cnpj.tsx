'use client'
import { Lock } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatarCpfCnpj } from '@/lib/documento'

// Os 6 campos de um CNPJ (#632), com os nomes que `criarLojaAction` lê no formulário. Ficam em admin/components para a tela do grupo usar os mesmos.
export const CAMPOS_DA_EMPRESA = ['razaoSocial', 'enderecoSede', 'cidadeSede', 'comarcaForo', 'emailContador'] as const
export const CAMPOS_DO_CNPJ = ['cnpj', ...CAMPOS_DA_EMPRESA] as const
export type CampoDoCnpj = (typeof CAMPOS_DO_CNPJ)[number]
export type CnpjNovo = Record<CampoDoCnpj, string>
export const CNPJ_EM_BRANCO = Object.fromEntries(CAMPOS_DO_CNPJ.map(c => [c, ''])) as CnpjNovo

/** A ajuda da "Cidade da sede" dos CNPJs: a mesma no Novo Grupo, no Nova Loja e no Editar Grupo. */
export const AJUDA_CIDADE_DA_SEDE = 'Sai no fecho do contrato ("Pouso Verde, 11/08/2026"), independente da loja que vendeu.'

const CAMPOS: Record<CampoDoCnpj, { rotulo: string; exemplo: string; ajuda?: string; larga?: true }> = {
  cnpj: { rotulo: 'CNPJ *', exemplo: '00.000.000/0001-00' },
  razaoSocial: { rotulo: 'Razão social', exemplo: 'EMPRESA EXEMPLO LTDA.', larga: true },
  enderecoSede: { rotulo: 'Endereço da sede', exemplo: 'Avenida X, n° 000, Bairro, CEP: 00.000-000, Cidade – UF', larga: true },
  cidadeSede: { rotulo: 'Cidade da sede', exemplo: 'Pouso Verde', ajuda: AJUDA_CIDADE_DA_SEDE },
  comarcaForo: { rotulo: 'Comarca do foro', exemplo: 'Pouso Verde, Minas Gerais' },
  emailContador: { rotulo: 'E-mail do contador', exemplo: 'contador@empresa.com.br', larga: true, ajuda: 'Para onde o sistema envia as notas deste CNPJ, quando você manda ao contador.' },
}

/**
 * `cnpjInvalido`: o servidor recusou o número digitado; só o campo CNPJ fica em vermelho (aria-invalid). `numeroTravado`: a ajuda sob o número,
 * que vira só leitura, com cadeado e sem campo para digitar (o número de um CNPJ já cadastrado não muda).
 */
export function CamposDoCnpj({ idBase, valores, onChange, cnpjInvalido, numeroTravado }: { idBase: string; valores: CnpjNovo; onChange: (campo: CampoDoCnpj, valor: string) => void; cnpjInvalido?: boolean; numeroTravado?: string }) {
  return (
    <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
      {CAMPOS_DO_CNPJ.map(campo => {
        const { rotulo, exemplo, ajuda, larga } = CAMPOS[campo]
        if (campo === 'cnpj' && numeroTravado !== undefined) return (
          <div key={campo} className="space-y-1.5 sm:col-span-2">
            <Label id={`${idBase}-${campo}-rotulo`} className="text-xs">CNPJ</Label>
            <div id={`${idBase}-${campo}`} role="group" aria-labelledby={`${idBase}-${campo}-rotulo`} className="flex min-h-9 items-center gap-2 rounded-lg border bg-muted px-2.5 py-1.5 text-sm tabular-nums text-muted-foreground">
              <Lock size={14} className="shrink-0" aria-hidden />{formatarCpfCnpj(valores.cnpj)}
            </div>
            <p className="text-[11px] text-muted-foreground">{numeroTravado}</p>
          </div>
        )
        return (
          <div key={campo} className={`space-y-1.5${larga ? ' sm:col-span-2' : ''}`}>
            <Label htmlFor={`${idBase}-${campo}`} className="text-xs">{rotulo}</Label>
            <Input id={`${idBase}-${campo}`} value={valores[campo]} onChange={e => onChange(campo, e.target.value)} placeholder={exemplo} className="h-9 text-sm" aria-invalid={(campo === 'cnpj' && cnpjInvalido) || undefined} />
            {ajuda && <p className="text-[11px] text-muted-foreground">{ajuda}</p>}
          </div>
        )
      })}
    </div>
  )
}
