import { cabeNoIntegerDoBanco } from '@/lib/numero-inteiro-banco'
import { diasParaSumir } from '@/lib/orcamento-pecas-prazo'

/** 15 por página: a aba Orçamentos do protótipo A aprovado. */
export const TAMANHO_PAGINA_ORCAMENTOS = 15

/** Texto do prazo na lista. Negativo já saiu do sistema: sem texto. */
export function textoDoPrazo(dias: number): string | null {
  if (dias < 0) return null
  if (dias === 0) return 'Some hoje'
  if (dias === 1) return 'Some amanhã'
  return `Some em ${dias} dias`
}

/** O prazo conta por dia de Brasília da última alteração (ver `orcamento-pecas-prazo`). */
export const textoDoPrazoEm = (alteradoEm: Date, hoje: string): string | null => textoDoPrazo(diasParaSumir(alteradoEm, hoje))

/** Aceita "148", "#148", "nº 148" e "n 148". Texto sem número inteiro positivo vira busca por nome. */
export function numeroDaBusca(texto: string): number | null {
  const achado = texto.trim().match(/^(?:n\s*[º°o.]?\s*|#)?\s*(\d+)$/i)
  if (!achado) return null
  const numero = Number(achado[1])
  return numero >= 1 && cabeNoIntegerDoBanco(numero) ? numero : null
}

/** Quem vê todas as lojas do grupo (admin_geral, admin_socio) ou só a própria loja. Loja fora do grupo não entra. */
export function lojasVisiveis(todasAsLojas: boolean, lojaId: string | null, lojasDoGrupo: readonly string[]): string[] {
  if (todasAsLojas) return [...lojasDoGrupo]
  return lojaId && lojasDoGrupo.includes(lojaId) ? [lojaId] : []
}
