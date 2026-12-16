// Texto do emitente desenhado dentro da imagem da logo (#428): com logo, a NG não escreve
// razão social nem endereço no DANFE. Puro, sem banco, para testar sem Postgres.

import { formatarCpfCnpj, soDigitosDoc } from '@/lib/documento'

export type EmitenteDanfe = {
  razaoSocial: string
  logradouro: string | null
  numero: string | null
  complemento: string | null
  bairro: string | null
  cep: string | null
  cidade: string | null
  uf: string | null
  cnpj: string
  telefone: string | null
  email: string | null
  /** A NG não tem site: vem do formulário da logo e fica na linha do CNPJ (`notagateway_config.site_danfe`). */
  site: string | null
}

const limpo = (s: string | null | undefined) => (s ?? '').trim()

export const cepFormatado = (c: string) => soDigitosDoc(c).replace(/^(\d{2})(\d{3})(\d{3})$/, '$1.$2-$3')

export function foneFormatado(f: string): string {
  const d = soDigitosDoc(f)
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return limpo(f)
}

/** "Rua, 10, Sala 2": logradouro, número e complemento, sem os que faltam. */
export function montarEndereco(p: { logradouro?: string | null; numero?: string | null; complemento?: string | null }): string {
  return [limpo(p.logradouro), limpo(p.numero), limpo(p.complemento)].filter(Boolean).join(', ')
}

/** Uma informação por linha, na ordem do DANFE do Sul de Minas; linha sem dado não aparece. */
export function linhasDoEmitente(e: EmitenteDanfe): { titulo: string; linhas: string[] } {
  const endereco = montarEndereco(e)
  const cidade = [e.cep && soDigitosDoc(e.cep) ? cepFormatado(e.cep) : '', limpo(e.cidade), limpo(e.uf)].filter(Boolean).join(' - ')
  const linhas = [
    endereco,
    limpo(e.bairro),
    cidade,
    `CNPJ ${formatarCpfCnpj(e.cnpj)}`,
    soDigitosDoc(e.telefone) ? `Fone ${foneFormatado(e.telefone!)}` : '',
    limpo(e.site),
    limpo(e.email),
  ]
  return { titulo: limpo(e.razaoSocial), linhas: linhas.filter(Boolean) }
}
