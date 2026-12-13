import { formatarCpfCnpj } from '@/lib/documento'
import { complementoDeConfiguracao } from '@/lib/nf-saida-vendedor'
import { emLista } from '@/lib/texto'

/** CNPJ que emite a NF, com a razão social do cadastro dele. Sempre de um CNPJ da Conta da venda. */
export type CnpjEmissor = { cnpj: string; razaoSocial: string | null }

/** Razão vazia ou só com espaço sai como ausente: não pode virar "()" na frase. */
export function cnpjComRazao(c: CnpjEmissor): string {
  const razao = c.razaoSocial?.trim()
  return `CNPJ ${formatarCpfCnpj(c.cnpj)}${razao ? ` (${razao})` : ''}`
}

export const avisoDoCnpjEmissor = (c: CnpjEmissor) => `A NF desta moto sai pelo ${cnpjComRazao(c)}`

/** A mesma frase para qualquer grupo: a prévia, a transmissão, a correção e o botão usam esta. */
export const fraseNaoPronto = (c: CnpjEmissor, faltas: readonly string[], podeAdministrar: boolean) =>
  `${avisoDoCnpjEmissor(c)}, que ainda não está pronto para emitir: ${emLista([...faltas])}. ${complementoDeConfiguracao(podeAdministrar)}.`

/** Sem A1 nem regra: consultar e cancelar a NF gravada não pedem nenhum dos dois. */
export const fraseNotaSemEmpresa = (c: CnpjEmissor, complemento: string) =>
  `Esta NF é do ${cnpjComRazao(c)}, que está sem empresa na Nota Gateway. ${complemento}.`
