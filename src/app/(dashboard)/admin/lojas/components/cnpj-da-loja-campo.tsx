'use client'
import { Lock } from 'lucide-react'
import { Label } from '@/components/ui/label'
import { formatarCpfCnpj } from '@/lib/documento'
import { FRASE_UM_CNPJ_SO } from '@/lib/grupo-cnpj'

export type CnpjDoGrupo = { id: string; cnpj: string; razaoSocial: string | null; lojas: number }

/** Valor da opção "Cadastrar novo CNPJ…": não é o id de CNPJ nenhum. */
export const NOVO_CNPJ = 'novo'
export const CLASSE_DO_SELECT = 'h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none'

const numeroERazao = (c: CnpjDoGrupo) => `${formatarCpfCnpj(c.cnpj)}${c.razaoSocial?.trim() ? ` · ${c.razaoSocial.trim()}` : ''}`
const rotuloDaOpcao = (c: CnpjDoGrupo) => `${numeroERazao(c)} (${c.lojas === 1 ? '1 loja' : `${c.lojas} lojas`})`

/** Select nativo, não o do design system: ele mostraria o id do CNPJ no lugar do texto. */
export function CnpjDaLojaSelect({ cnpjs, valor, onChange, comNovo = false, ajuda }: {
  cnpjs: CnpjDoGrupo[]; valor: string; onChange: (valor: string) => void; comNovo?: boolean; ajuda?: string
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor="loja-cnpj" className="text-xs">CNPJ da loja *</Label>
      <select id="loja-cnpj" value={valor} onChange={e => onChange(e.target.value)} className={CLASSE_DO_SELECT}>
        {cnpjs.map(c => <option key={c.id} value={c.id}>{rotuloDaOpcao(c)}</option>)}
        {comNovo && <option value={NOVO_CNPJ}>Cadastrar novo CNPJ…</option>}
      </select>
      {ajuda && <p className="text-[11px] text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

/** Grupo de um CNPJ só (chave desligada): a loja usa ele, e não há o que escolher. */
export function CnpjDaLojaFixo({ cnpj }: { cnpj: CnpjDoGrupo }) {
  return (
    <div className="space-y-1.5">
      <Label id="loja-cnpj-fixo-rotulo" className="text-xs">CNPJ da loja</Label>
      <div role="group" aria-labelledby="loja-cnpj-fixo-rotulo" className="flex min-h-9 items-center gap-2 rounded-lg border bg-muted px-2.5 py-1.5 text-sm text-muted-foreground">
        <Lock size={14} className="shrink-0" aria-hidden />{numeroERazao(cnpj)}
      </div>
      <p className="text-[11px] text-muted-foreground">{FRASE_UM_CNPJ_SO}</p>
    </div>
  )
}
