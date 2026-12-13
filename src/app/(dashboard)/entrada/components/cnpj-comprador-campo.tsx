'use client'

import type { Ref } from 'react'
import { formatarCpfCnpj } from '@/lib/documento'
import { FRASE_ESCOLHER_CNPJ_COMPRADOR } from '@/lib/entrada-destinatario'

export type CnpjComprador = { id: string; cnpj: string; razaoSocial: string | null }

// Textos da variante A do protótipo, aprovada pelo Luis em 13/12.
export const AJUDA_CNPJ_COMPRADOR_PLANILHA = 'A empresa do grupo que comprou estas motos, a mesma da NF de entrada. A NF de venda sai por ela. Vale para a planilha inteira: motos de outro comprador vão numa planilha à parte.'
export const AJUDA_CNPJ_COMPRADOR_MANUAL = 'A empresa do grupo que comprou estas motos, a mesma da NF de entrada. A NF de venda sai por ela.'
// Na lista só de XML o comprador é o destinatário da nota: o campo dá lugar a este aviso.
export const AVISO_CNPJ_COMPRADOR_XML = 'No XML, o comprador é o destinatário de cada nota: não precisa escolher.'

function rotuloDoCnpj({ cnpj, razaoSocial }: CnpjComprador) {
  const documento = formatarCpfCnpj(cnpj)
  return razaoSocial?.trim() ? `${razaoSocial.trim()} · ${documento}` : documento
}

// Select nativo, não o Select do design system: o valor é o id do CNPJ e ele mostraria o UUID.
// O ref leva o foco ao select quando o Registrar recusa a entrada sem escolha.
export function CnpjCompradorCampo({ ref, cnpjs, valor, onChange, ajuda, erro, obrigatorio }: {
  ref?: Ref<HTMLSelectElement>
  cnpjs: CnpjComprador[]
  valor: string
  onChange: (id: string) => void
  ajuda: string
  erro: boolean
  obrigatorio: boolean
}) {
  return (
    <div>
      <label htmlFor="cnpj-comprador" className="block text-sm text-muted-foreground mb-1">CNPJ comprador *</label>
      <select
        ref={ref}
        id="cnpj-comprador"
        value={valor}
        onChange={e => onChange(e.target.value)}
        aria-invalid={erro}
        aria-required={obrigatorio || undefined}
        aria-describedby={erro ? 'cnpj-comprador-ajuda cnpj-comprador-erro' : 'cnpj-comprador-ajuda'}
        className={`w-full border rounded-md px-3 py-2 text-sm${erro ? ' border-destructive' : ''}`}
      >
        <option value="">Selecione o CNPJ...</option>
        {cnpjs.map(c => (
          <option key={c.id} value={c.id}>{rotuloDoCnpj(c)}</option>
        ))}
      </select>
      <p id="cnpj-comprador-ajuda" className="text-xs text-muted-foreground mt-1">{ajuda}</p>
      {erro && <p id="cnpj-comprador-erro" role="alert" className="text-xs text-destructive mt-1">{FRASE_ESCOLHER_CNPJ_COMPRADOR}</p>}
    </div>
  )
}
