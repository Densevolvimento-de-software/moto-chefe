'use client'

import { formatarCpfCnpj } from '@/lib/documento'

export type CnpjComprador = { id: string; cnpj: string; razaoSocial: string | null }

// Textos do protótipo aprovado (variante A, `esteira/prototipos/entrada-cnpj-comprador-630`).
export const AJUDA_CNPJ_COMPRADOR_PLANILHA = 'A empresa do grupo que comprou estas motos, a mesma da NF de entrada. A NF de venda sai por ela. Vale para a planilha inteira: motos de outro comprador vão numa planilha à parte.'
export const AJUDA_CNPJ_COMPRADOR_MANUAL = 'A empresa do grupo que comprou estas motos, a mesma da NF de entrada. A NF de venda sai por ela.'

function rotuloDoCnpj({ cnpj, razaoSocial }: CnpjComprador) {
  const documento = formatarCpfCnpj(cnpj)
  return razaoSocial?.trim() ? `${razaoSocial.trim()} · ${documento}` : documento
}

// Select nativo, não o Select do design system: o valor é o id do CNPJ e ele mostraria o UUID.
export function CnpjCompradorCampo({ cnpjs, valor, onChange, ajuda }: {
  cnpjs: CnpjComprador[]
  valor: string
  onChange: (id: string) => void
  ajuda: string
}) {
  return (
    <div>
      <label htmlFor="cnpj-comprador" className="block text-sm text-muted-foreground mb-1">CNPJ comprador *</label>
      <select
        id="cnpj-comprador"
        value={valor}
        onChange={e => onChange(e.target.value)}
        aria-describedby="cnpj-comprador-ajuda"
        className="w-full border rounded-md px-3 py-2 text-sm"
      >
        <option value="">Selecione o CNPJ...</option>
        {cnpjs.map(c => (
          <option key={c.id} value={c.id}>{rotuloDoCnpj(c)}</option>
        ))}
      </select>
      <p id="cnpj-comprador-ajuda" className="text-xs text-muted-foreground mt-1">{ajuda}</p>
    </div>
  )
}
