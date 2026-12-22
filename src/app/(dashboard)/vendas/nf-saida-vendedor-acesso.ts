// Acesso do vendedor à NF de saída de uma venda (#535). Sem 'use server': a NF e o bloqueio da NF reusam a mesma decisão.

import { recusaDaVendaParaVendedor, type RecusaDaVendaNf } from '@/lib/nf-saida-vendedor'
import { podeOperarNfSaida } from './papeis-nf-saida'

type UsuarioDaNf = { papel: string; emiteNfSaida: boolean; lojaId: string | null }

/** Admin passa como antes. O vendedor só na venda da própria loja, com a permissão (#535). */
export function recusaDaVendaNf(usuario: UsuarioDaNf, venda: { lojaId: string }): RecusaDaVendaNf | null {
  if (podeOperarNfSaida(usuario.papel)) return null
  return recusaDaVendaParaVendedor({
    papel: usuario.papel, emiteNfSaida: usuario.emiteNfSaida, lojaDoUsuario: usuario.lojaId, lojaDaVenda: venda.lojaId,
  })
}
