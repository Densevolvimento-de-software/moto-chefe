import { ERRO_GENERICO, fraseParaTela } from '@/lib/notagateway/erro-tela'
import { podeOperarNfSaida } from './papeis-nf-saida'

/** Frase de erro das actions de NF de saída e de devolução: o que é nosso e a frase da NG passam; o resto vira a genérica. */
export function fraseDeErroNf(err: unknown, papel: string | null, origem: string): string {
  return fraseParaTela(err, papel !== null && podeOperarNfSaida(papel), origem) ?? ERRO_GENERICO
}
